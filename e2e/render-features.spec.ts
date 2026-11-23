import { expect, test } from "@playwright/test";
import { copyFile, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULTS } from "../src/constants.js";
import {
  addNodes,
  booleanNodes,
  createEmptyDocument,
  groupNodes,
  updateNodes,
} from "../src/core/document.js";
import { saveDocumentFile } from "../src/core/io.js";
import type { DesignDocument } from "../src/core/types.js";
import { diffPng, runCli, tempFile } from "../tests/helpers.js";

const v01 = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../fixtures/render.design.json");

async function compareRender(page: import("@playwright/test").Page, doc: DesignDocument, threshold: number = DEFAULTS.pixelDiffThreshold) {
  const file = await tempFile("feature.design.json");
  await saveDocumentFile(file, doc);
  await page.goto(`/?file=${encodeURIComponent(file)}&preview=1`);
  const surface = page.getByTestId("frame-surface");
  await expect(surface).toBeVisible();
  const canvasPng = await surface.screenshot({ type: "png", scale: "css" });
  const outPng = path.join(path.dirname(file), "export.png");
  const outSvg = path.join(path.dirname(file), "export.svg");
  await runCli(["export-png", file, "--out", outPng, "--size", "1x"]);
  await runCli(["export-svg", file, "--out", outSvg]);
  const exportedPng = await readFile(outPng);
  const svg = await readFile(outSvg, "utf8");
  const canvasVsExport = diffPng(Buffer.from(canvasPng), exportedPng);
  expect(canvasVsExport.ratio).toBeLessThan(threshold);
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
  expect(canvasVsBrowserSvg.ratio).toBeLessThan(threshold);
}

function frameDoc(width: number, height: number, fill: string | null, nodes: Parameters<typeof addNodes>[1]) {
  return addNodes(createEmptyDocument({ frame: { width, height, fill } }), nodes).document;
}

test("v0.1 fixture still matches canvas, PNG, and SVG", async ({ page }) => {
  const file = await tempFile("v01.design.json");
  await copyFile(v01, file);
  await page.goto(`/?file=${encodeURIComponent(file)}&preview=1`);
  const surface = page.getByTestId("frame-surface");
  await expect(surface).toBeVisible();
  const canvasPng = await surface.screenshot({ type: "png", scale: "css" });
  const outPng = path.join(path.dirname(file), "export.png");
  const outSvg = path.join(path.dirname(file), "export.svg");
  await runCli(["export-png", file, "--out", outPng]);
  await runCli(["export-svg", file, "--out", outSvg]);
  const exportedPng = await readFile(outPng);
  expect(diffPng(Buffer.from(canvasPng), exportedPng).ratio).toBeLessThan(DEFAULTS.pixelDiffThreshold);
  const svg = await readFile(outSvg, "utf8");
  expect(svg).toContain("rotate(20");
});

test("linear and radial gradients match across renderers", async ({ page }) => {
  const doc = frameDoc(160, 80, "#ffffff", [
    {
      type: "rect",
      x: 8,
      y: 8,
      width: 64,
      height: 64,
      fill: {
        type: "linear",
        angle: 0,
        stops: [
          { offset: 0, color: "#ff0000" },
          { offset: 1, color: "#0000ff" },
        ],
      },
    },
    {
      type: "ellipse",
      x: 88,
      y: 8,
      width: 64,
      height: 64,
      fill: {
        type: "radial",
        cx: 0.35,
        cy: 0.3,
        r: 0.7,
        stops: [
          { offset: 0, color: "#ffffff" },
          { offset: 1, color: "#114488" },
        ],
      },
    },
  ]);
  await compareRender(page, doc);
});

test("drop shadow, outer glow, and inner shadow match across renderers", async ({ page }) => {
  const doc = frameDoc(140, 80, "#ffffff", [
    {
      type: "rect",
      x: 24,
      y: 12,
      width: 40,
      height: 40,
      fill: "#3b5bdb",
      effects: [{ type: "dropShadow", x: 4, y: 6, blur: 4, color: "#000000", opacity: 0.55 }],
    },
    {
      type: "ellipse",
      x: 80,
      y: 12,
      width: 40,
      height: 40,
      fill: "#e03131",
      effects: [
        { type: "outerGlow", blur: 5, spread: 1, color: "#ff922b", opacity: 0.9 },
        { type: "innerShadow", x: 0, y: 3, blur: 3, color: "#000000", opacity: 0.45 },
      ],
    },
  ]);
  await compareRender(page, doc, DEFAULTS.effectPixelDiffThreshold);
});

test("outside stroke, group outline, boolean, mask, rotated group match", async ({ page }) => {
  let doc = frameDoc(220, 120, "#ffffff", [
    {
      type: "rect",
      x: 8,
      y: 24,
      width: 36,
      height: 36,
      fill: "#228be6",
      stroke: "#212529",
      strokeWidth: 8,
      strokeAlign: "outside",
      strokeLineJoin: "round",
    },
  ]);
  const pair = addNodes(doc, [
    { type: "rect", x: 56, y: 28, width: 28, height: 28, fill: "#fab005" },
    { type: "ellipse", x: 70, y: 28, width: 28, height: 28, fill: "#fab005" },
  ]);
  const unioned = booleanNodes(
    pair.document,
    pair.nodes.map((node) => node.id),
    "union",
  );
  const grouped = groupNodes(unioned.document, [unioned.node.id]);
  doc = updateNodes(grouped.document, [
    {
      id: grouped.group.id,
      patch: { outline: { stroke: "#212529", strokeWidth: 6, strokeLineJoin: "round" } },
    },
  ]);
  doc = addNodes(doc, [
    {
      type: "group",
      x: 120,
      y: 20,
      width: 40,
      height: 40,
      clip: true,
      children: [
        { type: "ellipse", x: 0, y: 0, width: 40, height: 40, fill: "#000000" },
        { type: "rect", x: 0, y: 0, width: 40, height: 40, fill: "#e03131" },
      ],
    },
    {
      type: "group",
      x: 168,
      y: 24,
      width: 36,
      height: 36,
      rotation: 28,
      children: [{ type: "rect", x: 4, y: 8, width: 28, height: 16, fill: "#2f9e44" }],
    },
  ]).document;
  await compareRender(page, doc, DEFAULTS.effectPixelDiffThreshold);
});

test("dropShadow inside an outlined group matches across renderers", async ({ page }) => {
  const doc = frameDoc(160, 120, "#ffffff", [
    {
      type: "group",
      outline: { stroke: "#c8c8c8", strokeWidth: 10, strokeLineJoin: "round" },
      children: [
        {
          type: "ellipse",
          x: 40,
          y: 24,
          width: 48,
          height: 48,
          fill: "#4aa3ff",
          effects: [{ type: "dropShadow", x: 8, y: 12, blur: 2, color: "#000000", opacity: 1 }],
        },
      ],
    },
  ]);
  await compareRender(page, doc, DEFAULTS.effectPixelDiffThreshold);
});
