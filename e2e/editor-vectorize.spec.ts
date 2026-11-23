import { expect, test } from "@playwright/test";
import { mkdir, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { addNodes, createEmptyDocument } from "../src/core/document.js";
import { saveDocumentFile } from "../src/core/io.js";
import type { DesignDocument, ImageNode } from "../src/core/types.js";
import { pngDataUrl, stripePng, TINY_RED_PNG } from "../tests/helpers.js";

async function saveDoc(doc: DesignDocument, name: string): Promise<string> {
  const dir = path.join(os.tmpdir(), `ld-e2e-${Date.now()}-${Math.random().toString(16).slice(2)}`);
  await mkdir(dir, { recursive: true });
  const file = path.join(dir, name);
  await saveDocumentFile(file, doc);
  return file;
}

test("vectorize an image from the property panel and undo restores it", async ({ page }) => {
  const seeded = addNodes(createEmptyDocument({ name: "Vectorize", frame: { width: 80, height: 80, fill: null } }), [
    { type: "image", name: "Dot", src: TINY_RED_PNG, x: 8, y: 8, width: 32, height: 32 },
  ]);
  const image = seeded.nodes[0] as ImageNode;
  const file = await saveDoc(seeded.document, "vectorize.design.json");
  await page.goto(`/?file=${encodeURIComponent(file)}`);
  await expect(page.getByTestId("frame-surface")).toBeVisible();
  await page.getByTestId(`layer-${image.id}`).click();
  await expect(page.getByTestId("vectorize-button")).toBeVisible();
  await page.getByTestId("vectorize-button").click();
  await expect(page.locator("[data-testid^='layer-group_']")).toHaveCount(1, { timeout: 15_000 });
  await expect(page.getByTestId("vectorize-button")).toHaveCount(0);
  await expect(page.locator("[data-testid^='layer-path_']")).toHaveCount(1, { timeout: 5_000 });

  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByTestId(`layer-${image.id}`)).toBeVisible();
  await expect(page.locator("[data-testid^='layer-group_']")).toHaveCount(0);
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByTestId("status-text")).toHaveText(/Saved/, { timeout: 10_000 });
  const saved = JSON.parse(await readFile(file, "utf8")) as DesignDocument;
  expect(saved.pages[0].frames[0].children[0].type).toBe("image");
});

test("vectorize sliders live-preview then apply", async ({ page }) => {
  const src = pngDataUrl(stripePng(8, 96, 32));
  const seeded = addNodes(createEmptyDocument({ name: "Preview", frame: { width: 120, height: 48, fill: null } }), [
    { type: "image", name: "Stripes", src, x: 8, y: 8, width: 96, height: 32 },
  ]);
  const image = seeded.nodes[0] as ImageNode;
  const file = await saveDoc(seeded.document, "vectorize-preview.design.json");
  await page.goto(`/?file=${encodeURIComponent(file)}`);
  await expect(page.getByTestId("frame-surface")).toBeVisible();
  await page.getByTestId(`layer-${image.id}`).click();
  const stats = page.getByTestId("vectorize-preview-stats");
  await expect(stats).toHaveAttribute("data-paths", /[1-9]/, { timeout: 15_000 });
  await expect(page.getByTestId("vectorize-preview")).toBeVisible();
  const beforePaths = Number(await stats.getAttribute("data-paths"));
  const beforeChars = Number(await stats.getAttribute("data-chars"));
  await page.getByTestId("prop-vectorize-colors").fill("3");
  await expect
    .poll(async () => `${await stats.getAttribute("data-paths")}:${await stats.getAttribute("data-chars")}`, {
      timeout: 15_000,
    })
    .not.toBe(`${beforePaths}:${beforeChars}`);
  await page.getByTestId("vectorize-button").click();
  await expect(page.locator("[data-testid^='layer-group_']")).toHaveCount(1, { timeout: 15_000 });
  await expect(page.getByTestId("vectorize-preview")).toHaveCount(0);
});
