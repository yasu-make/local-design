import { expect, test } from "@playwright/test";
import { copyFile, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULTS } from "../src/constants.js";
import { rasterizeSvg } from "../src/core/png.js";
import { diffPng, runCli, tempFile } from "../tests/helpers.js";

const fixture = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../fixtures/render.design.json");

test("canvas, PNG export, and rasterized SVG match", async ({ page }) => {
  const file = await tempFile("render.design.json");
  await copyFile(fixture, file);
  await page.goto(`/?file=${encodeURIComponent(file)}&preview=1`);
  const surface = page.getByTestId("frame-surface");
  await expect(surface).toBeVisible();
  await expect(surface.locator("rect").first()).toBeVisible();
  const canvasPng = await surface.screenshot({ type: "png", scale: "css" });

  const outPng = path.join(path.dirname(file), "export.png");
  const outSvg = path.join(path.dirname(file), "export.svg");
  await runCli(["export-png", file, "--out", outPng, "--scale", "1"]);
  await runCli(["export-svg", file, "--out", outSvg]);
  const exportedPng = await readFile(outPng);
  const svg = await readFile(outSvg, "utf8");
  const rasterized = rasterizeSvg(svg, 1, "#ffffff");

  const canvasVsExport = diffPng(Buffer.from(canvasPng), exportedPng);
  expect(canvasVsExport.ratio).toBeLessThan(DEFAULTS.pixelDiffThreshold);

  const svgVsExport = diffPng(rasterized, exportedPng);
  expect(svgVsExport.ratio).toBeLessThan(0.001);
});
