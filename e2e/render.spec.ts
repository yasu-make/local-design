import { expect, test } from "@playwright/test";
import { copyFile, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULTS } from "../src/constants.js";
import { rasterizeSvg } from "../src/core/png.js";
import { diffPng, runCli, tempFile } from "../tests/helpers.js";

const fixture = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../fixtures/render.design.json");

test("canvas, PNG export, and browser-rasterized SVG match", async ({ page }) => {
  const file = await tempFile("render.design.json");
  await copyFile(fixture, file);
  await page.goto(`/?file=${encodeURIComponent(file)}&preview=1`);
  const surface = page.getByTestId("frame-surface");
  await expect(surface).toBeVisible();
  await expect(surface.locator("rect").first()).toBeVisible();
  await expect(surface.locator("path")).toHaveCount(1);
  await expect(surface.locator("text")).toHaveCount(1);
  await expect(surface.locator("image")).toHaveCount(1);
  await expect(surface.locator("line")).toHaveCount(1);
  const canvasPng = await surface.screenshot({ type: "png", scale: "css" });

  const outPng = path.join(path.dirname(file), "export.png");
  const outSvg = path.join(path.dirname(file), "export.svg");
  await runCli(["export-png", file, "--out", outPng, "--scale", "1"]);
  await runCli(["export-svg", file, "--out", outSvg]);
  const exportedPng = await readFile(outPng);
  const svg = await readFile(outSvg, "utf8");
  expect(svg).toMatch(/<path\b/);
  expect(svg).toMatch(/C /);
  expect(svg).toMatch(/<text\b/);
  expect(svg).toMatch(/rotate\(20 /);
  expect(svg).toMatch(/<image\b/);

  const canvasVsExport = diffPng(Buffer.from(canvasPng), exportedPng);
  expect(canvasVsExport.ratio).toBeLessThan(DEFAULTS.pixelDiffThreshold);

  const svgBody = svg.replace(/^<\?xml[^>]*>\s*/u, "");
  await page.evaluate((markup) => {
    const host = document.createElement("div");
    host.setAttribute("data-testid", "svg-raster-host");
    host.style.cssText =
      "position:fixed;left:0;top:0;z-index:9999;margin:0;padding:0;background:#ffffff;line-height:0;";
    host.innerHTML = markup;
    const svgEl = host.querySelector("svg");
    if (svgEl) {
      svgEl.setAttribute("style", "display:block");
      host.style.width = `${svgEl.getAttribute("width")}px`;
      host.style.height = `${svgEl.getAttribute("height")}px`;
    }
    document.body.appendChild(host);
  }, svgBody);
  const browserSvgPng = await page.getByTestId("svg-raster-host").screenshot({ type: "png", scale: "css" });
  const canvasVsBrowserSvg = diffPng(Buffer.from(canvasPng), Buffer.from(browserSvgPng));
  expect(canvasVsBrowserSvg.ratio).toBeLessThan(DEFAULTS.pixelDiffThreshold);

  const resvgVsExport = diffPng(rasterizeSvg(svg, 1, "#ffffff"), exportedPng);
  expect(resvgVsExport.ratio).toBeLessThan(0.001);
});
