import { documentStamp } from "../src/server/document-stamp.js";
import { expect, test } from "@playwright/test";
import { mkdir, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createEmptyDocument } from "../src/core/document.js";
import { resolveRealPath } from "../src/core/paths.js";
import { saveDocumentFile } from "../src/core/io.js";

async function newDoc(): Promise<string> {
  const dir = path.join(os.tmpdir(), `ld-e2e-${Date.now()}-${Math.random().toString(16).slice(2)}`);
  await mkdir(dir, { recursive: true });
  const file = path.join(dir, "editor.design.json");
  await saveDocumentFile(file, createEmptyDocument("E2E"));
  return resolveRealPath(file);
}

test("draw a rect, move, change fill, undo, save, reload, export", async ({ page }) => {
  const file = await newDoc();
  await page.goto(`/?file=${encodeURIComponent(file)}`);
  await expect(page.getByTestId("frame-surface")).toBeVisible();

  await page.getByRole("button", { name: "Rectangle" }).click();
  const frame = page.getByTestId("frame-surface");
  const box = await frame.boundingBox();
  if (!box) throw new Error("frame bounding box missing");
  await page.mouse.move(box.x + 40, box.y + 40);
  await page.mouse.down();
  await page.mouse.move(box.x + 140, box.y + 110);
  await page.mouse.up();

  await expect(page.locator("[data-testid^='layer-rect_']")).toHaveCount(1);
  const fill = page.getByTestId("prop-fill");
  await expect(fill).toBeVisible();
  await fill.fill("#ff0000");
  await expect(fill).toHaveValue("#ff0000");

  const xBefore = Number(await page.getByTestId("prop-x").inputValue());
  const yBefore = Number(await page.getByTestId("prop-y").inputValue());
  const handle = page.locator("[data-testid='frame-surface'] [data-node-id]").first();
  const handleBox = await handle.boundingBox();
  if (!handleBox) throw new Error("node box missing");
  await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(handleBox.x + handleBox.width / 2 + 30, handleBox.y + handleBox.height / 2 + 20);
  await page.mouse.up();
  await expect
    .poll(async () => Number(await page.getByTestId("prop-x").inputValue()))
    .toBeGreaterThan(xBefore);
  await expect
    .poll(async () => Number(await page.getByTestId("prop-y").inputValue()))
    .toBeGreaterThan(yBefore);

  await page.getByRole("button", { name: "Undo" }).click();
  await expect
    .poll(async () => Number(await page.getByTestId("prop-x").inputValue()))
    .toBeCloseTo(xBefore, 0);

  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByTestId("status-text")).toHaveText(/Saved/, { timeout: 10_000 });

  const saved = JSON.parse(await readFile(file, "utf8")) as {
    pages: Array<{ frames: Array<{ children: Array<{ type: string; fill: string | null }> }> }>;
  };
  expect(saved.pages[0].frames[0].children[0].type).toBe("rect");
  expect(saved.pages[0].frames[0].children[0].fill).toBe("#ff0000");

  await page.reload();
  await expect(page.getByTestId("frame-surface")).toBeVisible();
  await page.locator("[data-testid^='layer-rect_']").click();
  await expect(page.getByTestId("prop-fill")).toHaveValue("#ff0000");

  const out = path.join(path.dirname(file), "ui.png");
  await page.route("**/api/export/dialog", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ saveFile: true, folder: true }) }),
  );
  await page.route("**/api/export/choose-file", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ status: "ok", handle: "e2e-file", displayPath: out }),
    }),
  );
  await page.route("**/api/export/png", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ outPath: out }) }),
  );
  await page.getByTestId("export-button").click();
  await page.getByTestId("export-choose").click();
  await expect(page.getByTestId("export-location")).toContainText("ui.png");
  await page.getByTestId("export-dialog").getByRole("button", { name: "Export" }).click();
  await expect(page.getByTestId("export-dialog")).toHaveCount(0);
  await expect(page.getByTestId("status-text")).toHaveText(/Exported/);
});

test("start screen Open loads a document", async ({ page }) => {
  const file = await newDoc();
  const document = JSON.parse(await readFile(file, "utf8"));
  await page.route("**/api/document/open", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        status: "ok",
        handle: "e2e-open",
        path: file,
        displayPath: file,
        document,
        stamp: documentStamp(document),
        recent: [{ path: file, name: "editor.design.json" }],
      }),
    }),
  );
  await page.goto("/");
  await page.getByRole("button", { name: "Open", exact: true }).click();
  await expect(page.getByTestId("frame-surface")).toBeVisible();
  await expect(page.getByTestId("file-name")).toHaveText("editor.design.json");
});
