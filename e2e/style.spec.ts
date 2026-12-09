import { expect, test, type Page } from "@playwright/test";
import { mkdir, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PNG } from "pngjs";
import { addFrame, addNodes, createEmptyDocument, listFrames, setStyle } from "../src/core/document.js";
import { saveDocumentFile } from "../src/core/io.js";
import { exportPngOp, exportSvgOp } from "../src/core/ops.js";
import type { DesignDocument } from "../src/core/types.js";

/** Two 200×200 frames, each with a full-size rect bound to the brand token, plus a plain rect in frame one. */
async function styledDoc() {
  const dir = path.join(os.tmpdir(), `ld-e2e-style-${Date.now()}-${Math.random().toString(16).slice(2)}`);
  await mkdir(dir, { recursive: true });
  const file = path.join(dir, "style.design.json");
  let doc = createEmptyDocument({ name: "Style", frame: { name: "One", width: 200, height: 200, fill: "#ffffff" } });
  doc = addFrame(doc, { name: "Two", width: 200, height: 200, x: 260, fill: "#ffffff" }).document;
  doc = setStyle(doc, { colors: { brand: "#ff0000" } }).document;
  const [one, two] = listFrames(doc).map((item) => item.frame.id);
  const a = addNodes(doc, [{ type: "rect", name: "Body", x: 0, y: 0, width: 200, height: 160, use: { fill: "brand" } }], one);
  const plain = addNodes(a.document, [{ type: "rect", name: "Plain", x: 0, y: 160, width: 200, height: 40, fill: "#888888" }], one);
  const b = addNodes(plain.document, [{ type: "rect", name: "Body", x: 0, y: 0, width: 200, height: 160, use: { fill: "brand" } }], two);
  await saveDocumentFile(file, b.document);
  return { file, one, two, bodyA: a.nodes[0].id, plain: plain.nodes[0].id, bodyB: b.nodes[0].id };
}

async function canvasPixel(page: Page, x: number, y: number) {
  const png = PNG.sync.read(await page.getByTestId("frame-surface").screenshot({ type: "png", scale: "css" }));
  const i = (png.width * y + x) * 4;
  return { r: png.data[i], g: png.data[i + 1], b: png.data[i + 2] };
}

async function saveAndRead(page: Page, file: string): Promise<DesignDocument> {
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByTestId("status-text")).toHaveText(/Saved/, { timeout: 10_000 });
  return JSON.parse(await readFile(file, "utf8")) as DesignDocument;
}

function fillOf(doc: DesignDocument, id: string): unknown {
  for (const { frame } of listFrames(doc)) {
    const found = frame.children.find((node) => node.id === id) as { fill?: unknown } | undefined;
    if (found) return found.fill;
  }
  return undefined;
}

test("editing a color token updates both frames in the canvas, the file, and exports", async ({ page }) => {
  const ids = await styledDoc();
  await page.goto(`/?file=${encodeURIComponent(ids.file)}`);
  await expect(page.getByTestId("frame-surface")).toBeVisible();
  await expect(page.getByTestId("style-token-brand")).toBeVisible();
  await expect(page.getByTestId("style-count-brand")).toHaveText("2");
  await expect.poll(() => canvasPixel(page, 100, 80)).toEqual({ r: 255, g: 0, b: 0 });

  await page.getByTestId("style-color-brand").fill("#0000ff");
  await expect.poll(() => canvasPixel(page, 100, 80)).toEqual({ r: 0, g: 0, b: 255 });
  await page.getByTestId("frame-switcher").click();
  await page.getByTestId(`frame-tab-${ids.two}`).click();
  await expect.poll(() => canvasPixel(page, 100, 80)).toEqual({ r: 0, g: 0, b: 255 });

  const saved = await saveAndRead(page, ids.file);
  expect(saved.style?.colors?.brand).toBe("#0000ff");
  expect(fillOf(saved, ids.bodyA)).toBe("#0000ff");
  expect(fillOf(saved, ids.bodyB)).toBe("#0000ff");

  for (const frameId of [ids.one, ids.two]) {
    const png = path.join(path.dirname(ids.file), `${frameId}.png`);
    const svg = path.join(path.dirname(ids.file), `${frameId}.svg`);
    await exportPngOp(ids.file, png, { frameId });
    await exportSvgOp(ids.file, svg, { frameId });
    const raster = PNG.sync.read(await readFile(png));
    const i = (raster.width * 80 + 100) * 4;
    expect([raster.data[i], raster.data[i + 1], raster.data[i + 2]]).toEqual([0, 0, 255]);
    const markup = await readFile(svg, "utf8");
    expect(markup).toContain("#0000ff");
    expect(markup).not.toContain("#ff0000");
  }

  // Undo restores the previous token color everywhere.
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => canvasPixel(page, 100, 80)).toEqual({ r: 255, g: 0, b: 0 });
});

test("adds a color token and applies it to the selection", async ({ page }) => {
  const ids = await styledDoc();
  await page.goto(`/?file=${encodeURIComponent(ids.file)}`);
  await expect(page.getByTestId("frame-surface")).toBeVisible();

  await page.getByTestId("style-new-name").fill("accent");
  await page.getByTestId("style-new-color").fill("#00ff00");
  await page.getByTestId("style-add").click();
  await expect(page.getByTestId("style-token-accent")).toBeVisible();
  await expect(page.getByTestId("style-count-accent")).toHaveText("0");

  await page.getByTestId(`layer-${ids.plain}`).click();
  await page.getByTestId("style-use-fill").selectOption("accent");
  await expect(page.getByTestId("style-count-accent")).toHaveText("1");
  await expect(page.getByTestId("prop-fill")).toHaveValue("#00ff00");
  await expect.poll(() => canvasPixel(page, 100, 180)).toEqual({ r: 0, g: 255, b: 0 });

  // Editing the fill by hand detaches the binding and keeps the new color.
  await page.getByTestId("prop-fill").fill("#123456");
  await page.getByTestId("prop-fill").press("Enter");
  await expect(page.getByTestId("style-use-fill")).toHaveValue("");
  await expect(page.getByTestId("style-count-accent")).toHaveText("0");

  const saved = await saveAndRead(page, ids.file);
  expect(saved.style?.colors?.accent).toBe("#00ff00");
  expect(fillOf(saved, ids.plain)).toBe("#123456");

  // Bad names are reported, not saved.
  await page.getByTestId("style-new-name").fill("Bad Name");
  await page.getByTestId("style-add").click();
  await expect(page.getByTestId("error-text")).toContainText("token name");
});
