import { documentStamp } from "../src/server/document-stamp.js";
import { expect, test, type Page } from "@playwright/test";
import { mkdir, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { addNodes, createEmptyDocument } from "../src/core/document.js";
import { resolveRealPath } from "../src/core/paths.js";
import { saveDocumentFile } from "../src/core/io.js";
import { templateFrame } from "../src/core/templates.js";
import type { DesignDocument } from "../src/core/types.js";
import { readPngSize } from "../tests/helpers.js";

async function tempPath(name: string): Promise<string> {
  const dir = path.join(os.tmpdir(), `ld-e2e-templates-${Date.now()}-${Math.random().toString(16).slice(2)}`);
  await mkdir(dir, { recursive: true });
  return resolveRealPath(path.join(dir, name));
}

async function previewSize(page: Page, filePath: string, size: string) {
  return page.evaluate(
    async ({ filePath, size }) => {
      const res = await fetch("/api/export/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-local-design-token": document.head.querySelector<HTMLMetaElement>('meta[name="local-design-token"]')?.content ?? "" },
        body: JSON.stringify({ path: filePath, size }),
      });
      return {
        width: res.headers.get("x-export-width"),
        height: res.headers.get("x-export-height"),
        bytes: Array.from(new Uint8Array(await res.arrayBuffer())),
      };
    },
    { filePath, size },
  );
}

test("New from Game icon 512 makes a transparent 512 frame with the safe area", async ({ page }, testInfo) => {
  const file = await tempPath("game.design.json");
  const requests: unknown[] = [];
  await page.route("**/api/document/new", async (route) => {
    const body = route.request().postDataJSON() as { template: string };
    requests.push(body);
    const document = createEmptyDocument({ name: "game", frame: templateFrame(body.template) });
    await saveDocumentFile(file, document);
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ status: "ok", path: file, document, stamp: documentStamp(document), recent: [{ path: file, name: "game.design.json" }] }),
    });
  });

  await page.goto("/");
  await page.getByTestId("new-button").click();
  await expect(page.getByTestId("template-picker")).toContainText("Game icon 512");
  await page.getByTestId("template-game-icon-512").click();
  expect(requests).toEqual([{ template: "game-icon-512" }]);

  const surface = page.getByTestId("frame-surface");
  await expect(surface).toBeVisible();
  await expect(surface).toHaveCSS("width", "512px");
  await expect(surface).toHaveCSS("height", "512px");
  await expect(surface).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  const saved = JSON.parse(await readFile(file, "utf8")) as DesignDocument;
  expect(saved.pages[0].frames[0]).toMatchObject({ width: 512, height: 512, fill: null });

  const guide = page.getByTestId("safe-area-guide");
  await expect(guide).toBeVisible();
  await expect(guide).toHaveAttribute("x", "20.48");
  await expect(guide).toHaveAttribute("width", "471.04");
  await page.screenshot({ path: testInfo.outputPath("game-icon-512-safe-area.png") });

  const toggle = page.getByTestId("safe-area-toggle");
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await toggle.click();
  await expect(guide).toHaveCount(0);
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await toggle.click();
  await expect(guide).toBeVisible();
});

test("Blank frames start without the safe area", async ({ page }) => {
  const file = await tempPath("blank.design.json");
  await saveDocumentFile(file, createEmptyDocument({ name: "blank", frame: templateFrame("Blank") }));
  await page.goto(`/?file=${encodeURIComponent(file)}`);
  await expect(page.getByTestId("frame-surface")).toBeVisible();
  await expect(page.getByTestId("safe-area-guide")).toHaveCount(0);
  await expect(page.getByTestId("safe-area-toggle")).toHaveAttribute("aria-pressed", "false");
});

test("export presets fill exact pixel sizes", async ({ page }) => {
  const file = await tempPath("preset.design.json");
  const seeded = addNodes(createEmptyDocument({ name: "preset", frame: templateFrame("Game icon 512") }), [
    { type: "rect", x: 128, y: 128, width: 256, height: 256, fill: "#1971C2" },
  ]);
  await saveDocumentFile(file, seeded.document);
  await page.goto(`/?file=${encodeURIComponent(file)}`);
  await expect(page.getByTestId("frame-surface")).toBeVisible();
  await page.getByTestId("export-button").click();

  await expect(page.getByTestId("export-preset-1x-2x")).toHaveCount(0);
  await page.getByTestId("export-preset-roblox-512").click();
  await expect(page.getByTestId("export-size")).toHaveValue("512w");
  await expect(page.getByTestId("export-dims")).toHaveText("512 x 512 px · 1x");
  const robloxSize = await page.getByTestId("export-size").inputValue();

  await page.getByTestId("export-preset-app-store-1024").click();
  await expect(page.getByTestId("export-size")).toHaveValue("1024w");
  await expect(page.getByTestId("export-dims")).toHaveText("1024 x 1024 px · 2x");
  const storeSize = await page.getByTestId("export-size").inputValue();

  await page.getByTestId("export-target").selectOption("all");
  await page.getByTestId("export-sizes").fill("64w");
  await page.getByTestId("export-preset-1x-2x").click();
  await expect(page.getByTestId("export-sizes")).toHaveValue("1x, 2x");
  await page.getByTestId("export-preset-roblox-512").click();
  await expect(page.getByTestId("export-sizes")).toHaveValue("512w");

  for (const [size, px] of [
    [robloxSize, 512],
    [storeSize, 1024],
  ] as const) {
    const preview = await previewSize(page, file, size);
    expect([preview.width, preview.height]).toEqual([String(px), String(px)]);
    expect(readPngSize(Buffer.from(preview.bytes))).toEqual({ width: px, height: px });
  }
});
