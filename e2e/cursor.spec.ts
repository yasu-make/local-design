import { expect, test, type Page } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { addNodes, createEmptyDocument } from "../src/core/document.js";
import { saveDocumentFile } from "../src/core/io.js";
import type { DesignDocument } from "../src/core/types.js";
import { resizeCursor } from "../src/editor/cursor.js";

async function saveDoc(doc: DesignDocument, name: string): Promise<string> {
  const dir = path.join(os.tmpdir(), `ld-e2e-${Date.now()}-${Math.random().toString(16).slice(2)}`);
  await mkdir(dir, { recursive: true });
  const file = path.join(dir, name);
  await saveDocumentFile(file, doc);
  return file;
}

async function viewportCursor(page: Page): Promise<string> {
  return page.getByTestId("canvas-viewport").evaluate((el) => getComputedStyle(el).cursor);
}

async function openSeededEditor(page: Page) {
  const seeded = addNodes(createEmptyDocument("Cursor"), [
    { type: "rect", name: "Box", x: 48, y: 48, width: 140, height: 90, fill: "#E03131" },
    {
      type: "rect",
      name: "Turned",
      x: 320,
      y: 180,
      width: 110,
      height: 110,
      rotation: 45,
      fill: "#1971C2",
    },
  ]);
  const [box, turned] = seeded.nodes;
  const file = await saveDoc(seeded.document, "cursor.design.json");
  await page.goto(`/?file=${encodeURIComponent(file)}`);
  await expect(page.getByTestId("frame-surface")).toBeVisible();
  return { box, turned };
}

test("select tool cursor on a node, empty canvas, and resize handles", async ({ page }) => {
  const { box, turned } = await openSeededEditor(page);
  const viewport = page.getByTestId("canvas-viewport");

  const frame = page.getByTestId("frame-surface");
  const frameBox = await frame.boundingBox();
  if (!frameBox) throw new Error("frame bounding box missing");
  await page.mouse.move(frameBox.x + 700, frameBox.y + 520);
  await expect(viewport).toHaveCSS("cursor", "default");

  const node = page.locator(`[data-testid="frame-surface"] [data-node-id="${box.id}"]`);
  await node.hover();
  await expect(viewport).toHaveCSS("cursor", "default");

  await page.getByTestId(`layer-name-${box.id}`).click();
  await page.locator('[data-handle="rotate"]').hover();
  expect(await viewportCursor(page)).toMatch(/^url\(/);
  await page.locator('[data-handle="se"]').hover();
  await expect(viewport).toHaveCSS("cursor", "nwse-resize");
  await page.locator('[data-handle="n"]').hover();
  await expect(viewport).toHaveCSS("cursor", "ns-resize");
  await page.locator('[data-handle="e"]').hover();
  await expect(viewport).toHaveCSS("cursor", "ew-resize");

  await page.getByTestId(`layer-name-${turned.id}`).click();
  await page.locator('[data-handle="n"]').hover();
  await expect(viewport).toHaveCSS("cursor", resizeCursor("n", 45));
  await page.locator('[data-handle="se"]').hover();
  await expect(viewport).toHaveCSS("cursor", resizeCursor("se", 45));
});

test("drawing tools set crosshair or text on empty canvas", async ({ page }) => {
  await openSeededEditor(page);
  const viewport = page.getByTestId("canvas-viewport");
  const tools: Array<{ name: string; cursor: string }> = [
    { name: "Rectangle", cursor: "crosshair" },
    { name: "Ellipse", cursor: "crosshair" },
    { name: "Line", cursor: "crosshair" },
    { name: "Pen", cursor: "crosshair" },
    { name: "Image", cursor: "crosshair" },
    { name: "Text", cursor: "text" },
  ];
  for (const item of tools) {
    await page.getByRole("button", { name: item.name, exact: true }).click();
    await expect(viewport).toHaveCSS("cursor", item.cursor);
  }
});

test("space pan uses grab then grabbing", async ({ page }) => {
  await openSeededEditor(page);
  const viewport = page.getByTestId("canvas-viewport");
  const box = await viewport.boundingBox();
  if (!box) throw new Error("viewport bounding box missing");
  await page.mouse.move(box.x + 20, box.y + 20);
  await page.keyboard.down(" ");
  await expect(viewport).toHaveCSS("cursor", "grab");
  await page.mouse.down();
  await page.mouse.move(box.x + 64, box.y + 48);
  await expect(viewport).toHaveCSS("cursor", "grabbing");
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).cursor)).toBe("grabbing");
  await page.mouse.up();
  await expect(viewport).toHaveCSS("cursor", "grab");
  await page.keyboard.up(" ");
  await expect(viewport).toHaveCSS("cursor", "default");
});

test("resize cursor stays after the pointer leaves the handle", async ({ page }) => {
  const { box } = await openSeededEditor(page);
  const viewport = page.getByTestId("canvas-viewport");
  await page.getByTestId(`layer-name-${box.id}`).click();
  const handle = page.locator('[data-handle="se"]');
  await handle.hover();
  await expect(viewport).toHaveCSS("cursor", "nwse-resize");
  const handleBox = await handle.boundingBox();
  if (!handleBox) throw new Error("handle bounding box missing");
  await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2);
  await page.mouse.down();
  const viewBox = await viewport.boundingBox();
  if (!viewBox) throw new Error("viewport bounding box missing");
  await page.mouse.move(viewBox.x + 24, viewBox.y + 24);
  await expect(viewport).toHaveCSS("cursor", "nwse-resize");
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).cursor)).toBe("nwse-resize");
  expect(await viewportCursor(page)).toBe("nwse-resize");
  await page.mouse.up();
});
