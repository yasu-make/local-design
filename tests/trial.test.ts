import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import express from "express";
import { PNG } from "pngjs";
import {
  addNodes,
  booleanNodes,
  createEmptyDocument,
  createNodeFromInput,
  firstFrame,
  groupNodes,
  updateNodes,
} from "../src/core/document.js";
import { AssetPathError, resolveDocumentAssetPath, resolveExportAssetPath } from "../src/core/images.js";
import { loadDocumentFile, saveDocumentFile } from "../src/core/io.js";
import { createDocumentFile, exportPngOp } from "../src/core/ops.js";
import { exportDocumentPng } from "../src/core/png.js";
import { createApiRouter } from "../src/server/app.js";
import { documentFrameToSvg } from "../src/core/svg.js";
import { pngPixel } from "./helpers.js";

function opaquePng(size = 8): Buffer {
  const png = new PNG({ width: size, height: size });
  for (let i = 0; i < size * size; i += 1) {
    const idx = i * 4;
    png.data[idx] = 255;
    png.data[idx + 1] = 0;
    png.data[idx + 2] = 0;
    png.data[idx + 3] = 255;
  }
  return PNG.sync.write(png);
}

describe("trial 1a: outline.detailWidth is thinner than the outer ring", () => {
  it("emits the custom seam width in SVG", () => {
    let doc = createEmptyDocument({ frame: { width: 80, height: 80, fill: "#ffffff" } });
    const added = addNodes(doc, [
      { type: "rect", x: 10, y: 20, width: 30, height: 30, fill: "#3366ff" },
      { type: "rect", x: 30, y: 20, width: 30, height: 30, fill: "#3366ff" },
    ]);
    const grouped = groupNodes(added.document, added.nodes.map((node) => node.id));
    doc = updateNodes(grouped.document, [
      {
        id: grouped.group.id,
        patch: {
          outline: {
            stroke: "#111111",
            strokeWidth: 9,
            strokeLineJoin: "round",
            detail: true,
            detailWidth: 3,
          },
        },
      },
    ]);
    const svg = documentFrameToSvg(doc);
    expect(svg).toContain('stroke-width="3"');
    expect(svg).not.toContain('stroke-width="9"');
  });
});

describe("trial 1b: decorative nodes do not get a seam ring", () => {
  it("does not put a dark ring around a white highlight ellipse", () => {
    let doc = createEmptyDocument({ frame: { width: 80, height: 80, fill: "#ffffff" } });
    const added = addNodes(doc, [
      { type: "ellipse", x: 8, y: 8, width: 64, height: 64, fill: "#3366ff" },
      { type: "ellipse", x: 28, y: 14, width: 16, height: 16, fill: "#ffffff", role: "decor", seam: false },
    ]);
    const grouped = groupNodes(added.document, added.nodes.map((node) => node.id));
    doc = updateNodes(grouped.document, [
      {
        id: grouped.group.id,
        patch: {
          outline: { stroke: "#000000", strokeWidth: 8, strokeLineJoin: "round", detail: true, detailWidth: 6 },
        },
      },
    ]);
    const png = exportDocumentPng(doc);
    const highlight = pngPixel(png, 36, 22);
    expect(highlight.r).toBeGreaterThan(200);
    expect(highlight.g).toBeGreaterThan(200);
    expect(highlight.b).toBeGreaterThan(200);
    const rim = pngPixel(png, 26, 22);
    expect(rim.b).toBeGreaterThan(150);
    expect(rim.r).toBeLessThan(80);
  });
});

describe("trial 1c: seams appear between clip groups", () => {
  it("draws a dark seam where a gift lid clip group meets the body", () => {
    const doc = addNodes(createEmptyDocument({ frame: { width: 120, height: 120, fill: "#ffffff" } }), [
      {
        type: "group",
        x: 0,
        y: 0,
        width: 120,
        height: 120,
        outline: { stroke: "#111111", strokeWidth: 8, strokeLineJoin: "round", detail: true, detailWidth: 4 },
        children: [
          {
            type: "group",
            x: 20,
            y: 50,
            width: 80,
            height: 50,
            clip: true,
            children: [
              { type: "rect", x: 0, y: 0, width: 80, height: 50, fill: "#000000" },
              { type: "rect", x: 0, y: 0, width: 80, height: 50, fill: "#e8b923" },
            ],
          },
          {
            type: "group",
            x: 16,
            y: 30,
            width: 88,
            height: 20,
            clip: true,
            children: [
              { type: "rect", x: 0, y: 0, width: 88, height: 20, fill: "#000000" },
              { type: "rect", x: 0, y: 0, width: 88, height: 20, fill: "#c0392b" },
            ],
          },
        ],
      },
    ]).document;
    const png = exportDocumentPng(doc);
    const seam = pngPixel(png, 60, 50);
    expect(seam.r).toBeLessThan(80);
    expect(seam.g).toBeLessThan(80);
    expect(seam.b).toBeLessThan(80);
    const lid = pngPixel(png, 60, 40);
    expect(lid.r).toBeGreaterThan(140);
    const body = pngPixel(png, 60, 70);
    expect(body.g).toBeGreaterThan(80);
    expect(body.r).toBeGreaterThan(80);
  });
});

describe("trial 2: hard-edged gradient stops", () => {
  it("keeps a sharp color step in SVG and PNG", () => {
    const doc = addNodes(createEmptyDocument({ frame: { width: 100, height: 40, fill: "#000000" } }), [
      {
        type: "rect",
        x: 0,
        y: 0,
        width: 100,
        height: 40,
        fill: {
          type: "linear",
          angle: 0,
          stops: [
            { offset: 0, color: "#ffffff" },
            { offset: 0.5, color: "#ffffff" },
            { offset: 0.5, color: "#000000" },
            { offset: 1, color: "#000000" },
          ],
        },
      },
    ]).document;
    const svg = documentFrameToSvg(doc);
    expect(svg).toMatch(/offset="0\.5"/);
    expect(svg).toMatch(/offset="0\.5001"/);
    const png = exportDocumentPng(doc);
    const left = pngPixel(png, 20, 20);
    expect(left.r).toBeGreaterThan(200);
    expect(left.g).toBeGreaterThan(200);
    expect(left.b).toBeGreaterThan(200);
    const right = pngPixel(png, 80, 20);
    expect(right.r).toBeLessThan(40);
    expect(right.g).toBeLessThan(40);
    expect(right.b).toBeLessThan(40);
  });
});

describe("trial 3: auto-sized group rotation pivots on content center", () => {
  it("keeps a tall sword on its content center after 45 degree rotation", () => {
    const node = createNodeFromInput({
      type: "group",
      rotation: 45,
      children: [{ type: "rect", x: 40, y: 0, width: 20, height: 80, fill: "#111111" }],
    });
    expect(node.width).toBe(60);
    expect(node.height).toBe(80);
    expect(node.x).toBe(0);
    expect(node.y).toBe(0);
    expect(node.type).toBe("group");
    if (node.type === "group") expect(node.children[0].x).toBe(40);
    const doc = addNodes(createEmptyDocument({ frame: { width: 100, height: 80, fill: "#ffffff" } }), [
      {
        type: "group",
        rotation: 45,
        children: [{ type: "rect", x: 40, y: 0, width: 20, height: 80, fill: "#111111" }],
      },
    ]).document;
    const png = exportDocumentPng(doc);
    const center = pngPixel(png, 50, 40);
    expect(center.r).toBeLessThan(50);
    expect(center.g).toBeLessThan(50);
    expect(center.b).toBeLessThan(50);
    const drifted = pngPixel(png, 18, 18);
    expect(drifted.r).toBeGreaterThan(200);
    expect(drifted.g).toBeGreaterThan(200);
    expect(drifted.b).toBeGreaterThan(200);
  });
});

describe("trial 4: boolean radius fillets the inner corner", () => {
  it("rounds the inner L corner after union", () => {
    const added = addNodes(createEmptyDocument({ frame: { width: 80, height: 80, fill: "#ffffff" } }), [
      { type: "rect", x: 8, y: 8, width: 48, height: 24, fill: "#cc2200" },
      { type: "rect", x: 8, y: 8, width: 24, height: 48, fill: "#cc2200" },
    ]);
    const ids = added.nodes.map((node) => node.id);
    const sharp = booleanNodes(added.document, ids, "union", 0);
    const rounded = booleanNodes(added.document, ids, "union", 10);
    const sharpPng = exportDocumentPng(sharp.document);
    const roundPng = exportDocumentPng(rounded.document);
    const crotchSharp = pngPixel(sharpPng, 33, 33);
    expect(crotchSharp.r).toBeGreaterThan(200);
    expect(crotchSharp.g).toBeGreaterThan(200);
    const crotchRound = pngPixel(roundPng, 33, 33);
    expect(crotchRound.r).toBeGreaterThan(150);
    expect(crotchRound.g).toBeLessThan(80);
    const core = pngPixel(roundPng, 16, 16);
    expect(core.r).toBeGreaterThan(150);
  });
});

describe("trial 5: HTTP asset jail vs CLI/MCP export roots", () => {
  it("keeps /api/asset inside the document directory and names the CLI/MCP fix", async () => {
    const docDir = await mkdtemp(path.join(os.tmpdir(), "ld-doc-"));
    const assetDir = await mkdtemp(path.join(os.tmpdir(), "ld-assets-"));
    const file = path.join(docDir, "icon.design.json");
    const outside = path.join(assetDir, "dot.png");
    await writeFile(outside, opaquePng());
    await createDocumentFile(file, "Icon", { width: 16, height: 16, fill: "#ffffff" });
    let doc = await loadDocumentFile(file);
    doc = addNodes(doc, [{ type: "image", x: 0, y: 0, width: 16, height: 16, src: outside }]).document;
    await saveDocumentFile(file, doc);

    expect(() => resolveDocumentAssetPath(outside, file)).toThrow(AssetPathError);
    expect(() => resolveExportAssetPath(outside, file)).toThrow(/--asset-root|assetRoots|LOCAL_DESIGN_ASSET_ROOTS/);
    expect(resolveExportAssetPath(outside, file, [assetDir])).toBe(path.resolve(outside));

    const app = express();
    app.use("/api", createApiRouter());
    const server = await new Promise<http.Server>((resolve) => {
      const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
    });
    try {
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("no port");
      const url = `http://127.0.0.1:${address.port}/api/asset?file=${encodeURIComponent(file)}&src=${encodeURIComponent(outside)}`;
      const res = await fetch(url);
      expect(res.status).toBe(403);
    } finally {
      await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
    }

    const out = path.join(docDir, "ok.png");
    await expect(exportPngOp(file, out)).rejects.toThrow(/--asset-root|assetRoots|LOCAL_DESIGN_ASSET_ROOTS/);
    const result = await exportPngOp(file, out, { assetRoots: [assetDir] });
    expect(result.outPath).toBe(path.resolve(out));
    expect(pngPixel(await readFile(out), 2, 2).r).toBeGreaterThan(200);
  });
});

describe("trial 6: fill alpha and blend mode stay translucent", () => {
  it("renders 50% white over black as gray in PNG and SVG", () => {
    const doc = addNodes(createEmptyDocument({ frame: { width: 40, height: 40, fill: "#000000" } }), [
      { type: "rect", x: 0, y: 0, width: 40, height: 40, fill: "#ffffff80" },
    ]).document;
    const svg = documentFrameToSvg(doc);
    expect(svg).toContain("fill-opacity");
    const png = exportDocumentPng(doc);
    const pixel = pngPixel(png, 20, 20);
    expect(pixel.r).toBeGreaterThan(90);
    expect(pixel.r).toBeLessThan(170);
    expect(pixel.g).toBeGreaterThan(90);
    expect(pixel.g).toBeLessThan(170);
    expect(pixel.a).toBeGreaterThan(200);
  });

  it("multiplies overlapping fills in PNG and SVG", () => {
    const doc = addNodes(createEmptyDocument({ frame: { width: 40, height: 40, fill: "#ffffff" } }), [
      { type: "rect", x: 0, y: 0, width: 30, height: 30, fill: "#ff0000" },
      { type: "rect", x: 10, y: 10, width: 30, height: 30, fill: "#0000ff", blendMode: "multiply" },
    ]).document;
    const svg = documentFrameToSvg(doc);
    expect(svg).toContain("mix-blend-mode:multiply");
    const png = exportDocumentPng(doc);
    const overlap = pngPixel(png, 20, 20);
    expect(overlap.r).toBeLessThan(40);
    expect(overlap.g).toBeLessThan(40);
    expect(overlap.b).toBeLessThan(40);
  });
});

describe("trial 7: outline does not merge two handle holes into one blob", () => {
  it("keeps separate holes in two overlapping loops", () => {
    let doc = createEmptyDocument({ frame: { width: 100, height: 80, fill: "#ffffff" } });
    const left = addNodes(doc, [
      { type: "ellipse", x: 8, y: 8, width: 48, height: 56, fill: "#4A90D9" },
      { type: "ellipse", x: 18, y: 18, width: 28, height: 36, fill: "#00ff00" },
    ]);
    const leftPath = booleanNodes(
      left.document,
      left.nodes.map((node) => node.id),
      "subtract",
    );
    const right = addNodes(leftPath.document, [
      { type: "ellipse", x: 36, y: 8, width: 48, height: 56, fill: "#4A90D9" },
      { type: "ellipse", x: 46, y: 18, width: 28, height: 36, fill: "#00ff00" },
    ]);
    const rightIds = right.nodes.slice(-2).map((node) => node.id);
    const rightPath = booleanNodes(right.document, rightIds, "subtract");
    const grouped = groupNodes(
      rightPath.document,
      firstFrame(rightPath.document).children.map((node) => node.id),
    );
    doc = updateNodes(grouped.document, [
      {
        id: grouped.group.id,
        patch: { outline: { stroke: "#111111", strokeWidth: 10, strokeLineJoin: "round" } },
      },
    ]);
    const png = exportDocumentPng(doc);
    const leftHole = pngPixel(png, 32, 36);
    expect(leftHole.r).toBeGreaterThan(200);
    expect(leftHole.g).toBeGreaterThan(200);
    expect(leftHole.b).toBeGreaterThan(200);
    const rightHole = pngPixel(png, 60, 36);
    expect(rightHole.r).toBeGreaterThan(200);
    expect(rightHole.g).toBeGreaterThan(200);
    expect(rightHole.b).toBeGreaterThan(200);
    const bridge = pngPixel(png, 46, 36);
    expect(bridge.b).toBeGreaterThan(80);
    expect(bridge.r).toBeLessThan(80);
  });
});
