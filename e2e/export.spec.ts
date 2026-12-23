import { expect, test, type Page } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { addNodes, createEmptyDocument } from "../src/core/document.js";
import { saveDocumentFile } from "../src/core/io.js";
import type { DesignDocument } from "../src/core/types.js";
import { readPngSize } from "../tests/helpers.js";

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

test("transparent checkbox starts checked when the frame fill is null", async ({ page }) => {
  const file = await saveDoc(
    createEmptyDocument({ name: "Clear", frame: { width: 64, height: 64, fill: null } }),
    "clear.design.json",
  );
  await page.goto(`/?file=${encodeURIComponent(file)}`);
  await expect(page.getByTestId("frame-surface")).toBeVisible();
  await page.getByTestId("export-button").click();
  await expect(page.getByTestId("export-transparent")).toBeChecked();
});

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

  await page.getByTestId("export-button").click();
  await expect(page.getByTestId("export-dialog")).toBeVisible();
  await expect(page.getByTestId("export-confirm")).toBeDisabled();
  await expect(page.getByTestId("export-preview-image")).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId("export-dims")).toContainText("128 x 96 px");

  await page.getByTestId("export-size").fill("64w");
  await expect(page.getByTestId("export-dims")).toContainText("64 x 48 px");
  await expect(page.getByTestId("export-dims")).toContainText("0.5x");
  await expect(page.getByTestId("export-preview-image")).toBeVisible();

  await expect(page.getByTestId("export-transparent")).not.toBeChecked();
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
  await page.getByTestId("export-button").click();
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
  await page.getByTestId("export-button").click();
  await expect(page.getByTestId("export-dialog").getByTestId("export-need-dialog")).toContainText("system file dialog");
  await expect(page.getByTestId("export-confirm")).toBeDisabled();
});

test("sidebar export crops a selected icon and reports its size", async ({ page }, testInfo) => {
  const seeded = addNodes(
    createEmptyDocument({ name: "Poster", frame: { name: "Board", width: 512, height: 512, fill: "#eeeeee" } }),
    [{ type: "rect", name: "Icon", x: 80, y: 120, width: 100, height: 80, fill: "#111111" }],
  );
  const file = await saveDoc(seeded.document, "sidebar.design.json");
  const nodeId = seeded.nodes[0].id;
  const out = path.join(path.dirname(file), "icon.png");
  await stubChooser(page, out);
  await page.goto(`/?file=${encodeURIComponent(file)}`);
  await expect(page.getByTestId("frame-surface")).toBeVisible();
  await page.getByTestId(`layer-${nodeId}`).click();
  await page.getByTestId("export-toggle").click();
  await expect(page.getByTestId("export-sidebar-target")).toHaveText("Icon");
  await expect(page.getByTestId("export-sidebar-dims")).toContainText("100 x 80 px");

  const preview = await page.evaluate(async ({ filePath, id }) => {
    const token = document.head.querySelector<HTMLMetaElement>('meta[name="local-design-token"]')?.content;
    const res = await fetch("/api/export/preview", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-local-design-token": token ?? "" },
      body: JSON.stringify({ path: filePath, ids: [id], size: "1x" }),
    });
    return {
      width: res.headers.get("x-export-width"),
      height: res.headers.get("x-export-height"),
      bytes: Array.from(new Uint8Array(await res.arrayBuffer())),
    };
  }, { filePath: file, id: nodeId });
  expect(preview.width).toBe("100");
  expect(preview.height).toBe("80");
  expect(readPngSize(Buffer.from(preview.bytes))).toEqual({ width: 100, height: 80 });

  await page.getByTestId("export-sidebar-size").fill("64w");
  await expect(page.getByTestId("export-sidebar-dims")).toContainText("64 x 51 px");
  await page.getByTestId("export-sidebar-export").click();
  await expect(page.getByTestId("status-text")).toHaveText(/Exported/);

  await page.getByTestId("property-panel").screenshot({ path: testInfo.outputPath("sidebar_export.png") });
});
