import { expect, test, type Page } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { addNodes, createEmptyDocument } from "../src/core/document.js";
import { saveDocumentFile } from "../src/core/io.js";
import type { DesignDocument } from "../src/core/types.js";

async function saveDoc(doc: DesignDocument, name: string): Promise<string> {
  const dir = path.join(os.tmpdir(), `ld-e2e-export-${Date.now()}-${Math.random().toString(16).slice(2)}`);
  await mkdir(dir, { recursive: true });
  const file = path.join(dir, name);
  await saveDocumentFile(file, doc);
  return file;
}

async function stubChooser(page: Page, displayPath: string): Promise<void> {
  await page.route("**/api/export/dialog", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ saveFile: true, folder: true }) }),
  );
  await page.route("**/api/export/choose-file", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ status: "ok", handle: "e2e-file", displayPath }),
    }),
  );
  await page.route("**/api/export/choose-folder", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ status: "ok", handle: "e2e-folder", displayPath }),
    }),
  );
  await page.route("**/api/export/png", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ outPath: displayPath }) }),
  );
  await page.route("**/api/export/svg", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ outPath: displayPath }) }),
  );
  await page.route("**/api/export/all", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ files: [{ outPath: displayPath }] }),
    }),
  );
}

test("size input, preview, and stubbed save dialog", async ({ page }) => {
  const seeded = addNodes(
    createEmptyDocument({ name: "Export", frame: { width: 128, height: 96, fill: "#ffffff" } }),
    [{ type: "ellipse", x: 44, y: 28, width: 40, height: 40, fill: "#E03131" }],
  );
  const file = await saveDoc(seeded.document, "size.design.json");
  const out = path.join(path.dirname(file), "picked.png");
  await stubChooser(page, out);
  await page.goto(`/?file=${encodeURIComponent(file)}`);
  await expect(page.getByTestId("frame-surface")).toBeVisible();

  await page.getByRole("button", { name: "Export" }).click();
  await expect(page.getByTestId("export-dialog")).toBeVisible();
  await expect(page.getByTestId("export-confirm")).toBeDisabled();
  await expect(page.getByTestId("export-preview-image")).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId("export-dims")).toContainText("128 x 96 px");

  await page.getByTestId("export-size").fill("64w");
  await expect(page.getByTestId("export-dims")).toContainText("64 x 48 px");
  await expect(page.getByTestId("export-dims")).toContainText("0.5x");
  await expect(page.getByTestId("export-preview-image")).toBeVisible();

  await page.getByTestId("export-transparent").check();
  await expect(page.getByTestId("export-preview-image")).toBeVisible();

  await page.getByTestId("export-size").fill("64");
  await expect(page.getByTestId("export-size-error")).toContainText("Invalid export size");

  await page.getByTestId("export-size").fill("2x");
  await expect(page.getByTestId("export-size-error")).toHaveCount(0);
  await expect(page.getByTestId("export-dims")).toContainText("256 x 192 px");

  await page.getByTestId("export-choose").click();
  await expect(page.getByTestId("export-location")).toContainText("picked.png");
  await expect(page.getByTestId("export-confirm")).toBeEnabled();
  await page.getByTestId("export-confirm").click();
  await expect(page.getByTestId("export-dialog")).toHaveCount(0);
  await expect(page.getByTestId("status-text")).toHaveText(/Exported/);
});

test("replace confirmation and missing system dialog", async ({ page }) => {
  const seeded = addNodes(createEmptyDocument("Export"), [
    { type: "rect", x: 20, y: 20, width: 40, height: 24, fill: "#1971C2" },
  ]);
  const file = await saveDoc(seeded.document, "replace.design.json");
  const out = path.join(path.dirname(file), "exists.png");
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
  await page.route("**/api/export/png", async (route) => {
    const body = route.request().postDataJSON() as { overwrite?: boolean };
    if (!body.overwrite) {
      await route.fulfill({
        status: 409,
        contentType: "application/json",
        body: JSON.stringify({ code: "exists", error: "File already exists", files: ["exists.png"] }),
      });
      return;
    }
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ outPath: out }) });
  });
  await page.goto(`/?file=${encodeURIComponent(file)}`);
  await expect(page.getByTestId("frame-surface")).toBeVisible();
  await page.getByRole("button", { name: "Export" }).click();
  await page.getByTestId("export-choose").click();
  await page.getByTestId("export-confirm").click();
  await expect(page.getByTestId("export-replace")).toBeVisible();
  await page.getByTestId("export-replace-confirm").click();
  await expect(page.getByTestId("export-dialog")).toHaveCount(0);
  await expect(page.getByTestId("status-text")).toHaveText(/Exported/);

  const missing = await saveDoc(seeded.document, "nodialog.design.json");
  await page.unroute("**/api/export/dialog");
  await page.route("**/api/export/dialog", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ saveFile: false, folder: false }) }),
  );
  await page.goto(`/?file=${encodeURIComponent(missing)}`);
  await expect(page.getByTestId("frame-surface")).toBeVisible();
  await page.getByRole("button", { name: "Export" }).click();
  await expect(page.getByTestId("export-need-dialog")).toContainText("system file dialog");
  await expect(page.getByTestId("export-confirm")).toBeDisabled();
});
