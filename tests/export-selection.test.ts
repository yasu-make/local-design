import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { addNodes, createEmptyDocument, firstFrame, groupNodes, updateNodes } from "../src/core/document.js";
import { exportCanvasBox } from "../src/core/export-bounds.js";
import { saveDocumentFile } from "../src/core/io.js";
import { exportPngOp } from "../src/core/ops.js";
import { exportFramePng, exportFramePngResult, rasterizeSvg } from "../src/core/png.js";
import { frameToSvg } from "../src/core/svg.js";
import { pngPixel, readPngSize, runCli, tempDir, TINY_RED_PNG } from "./helpers.js";

function opaqueBounds(png: Buffer): { x: number; y: number; width: number; height: number } {
  const { width, height } = readPngSize(png);
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (pngPixel(png, x, y).a < 32) continue;
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
  }
  return { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
}

function iconDoc() {
  return addNodes(
    createEmptyDocument({
      name: "Poster",
      frame: { name: "Board", width: 512, height: 512, fill: "#eeeeee" },
    }),
    [{ type: "rect", name: "Icon", x: 80, y: 120, width: 100, height: 80, fill: "#111111" }],
  );
}

describe("selection export bounds", () => {
  it("crops a 100x80 icon in a 512 frame at 1x and 64w", () => {
    const { document, nodes } = iconDoc();
    const frame = firstFrame(document);
    const box = exportCanvasBox(frame, [nodes[0].id]);
    expect(box).toMatchObject({ minX: 80, minY: 120, width: 100, height: 80 });

    const png = exportFramePng(frame, { nodeIds: [nodes[0].id], size: "1x" });
    expect(readPngSize(png)).toEqual({ width: 100, height: 80 });
    expect(pngPixel(png, 0, 0).a).toBeGreaterThan(200);
    expect(pngPixel(png, 99, 79).a).toBeGreaterThan(200);
    expect(pngPixel(png, 0, 0).r).toBeLessThan(40);

    const w = exportFramePngResult(frame, { nodeIds: [nodes[0].id], size: "64w" });
    expect(w.size).toMatchObject({ width: 64, height: 51, scale: 0.64, spec: "64w" });
    expect(readPngSize(w.png)).toEqual({ width: 64, height: 51 });

    const svg = frameToSvg(frame, { selectionOnly: [nodes[0].id] });
    expect(svg).toMatch(/viewBox="80 120 100 80"/);
    expect(svg).toMatch(/width="100"/);
    expect(svg).not.toMatch(/data-frame-bg/);
  });

  it("keeps frame export at the frame size", () => {
    const { document } = iconDoc();
    const frame = firstFrame(document);
    const png = exportFramePng(frame, { size: "1x" });
    expect(readPngSize(png)).toEqual({ width: 512, height: 512 });
    expect(frameToSvg(frame)).toMatch(/viewBox="0 0 512 512"/);
  });

  it("clips crossing content and excludes outside pixels in full PNG and SVG exports", () => {
    const { document } = addNodes(createEmptyDocument({ frame: { width: 80, height: 60, fill: "#ffffff" } }), [
      { type: "rect", x: -10, y: 50, width: 30, height: 30, fill: "#000000" },
      { type: "rect", x: 85, y: 10, width: 20, height: 20, fill: "#00ff00" },
      { type: "image", x: 70, y: -10, width: 20, height: 20, src: TINY_RED_PNG },
    ]);
    const frame = firstFrame(document);
    const svg = frameToSvg(frame);
    expect(svg).toContain('overflow="hidden" width="80" height="60" viewBox="0 0 80 60"');
    expect(svg).toContain(TINY_RED_PNG);
    for (const png of [exportFramePng(frame, { size: "1x" }), rasterizeSvg(svg)]) {
      expect(readPngSize(png)).toEqual({ width: 80, height: 60 });
      expect(pngPixel(png, 0, 59)).toMatchObject({ r: 0, g: 0, b: 0 });
      expect(pngPixel(png, 20, 59)).toMatchObject({ r: 255, g: 255, b: 255 });
      expect(pngPixel(png, 79, 0)).toMatchObject({ r: 255, g: 128, b: 128 });
    }
  });

  it("unions multi-selection in frame space", () => {
    const added = addNodes(
      createEmptyDocument({ frame: { width: 512, height: 512, fill: "#ffffff" } }),
      [
        { type: "rect", x: 10, y: 20, width: 30, height: 20, fill: "#111111" },
        { type: "rect", x: 80, y: 40, width: 20, height: 30, fill: "#222222" },
      ],
    );
    const frame = firstFrame(added.document);
    const ids = added.nodes.map((node) => node.id);
    const box = exportCanvasBox(frame, ids);
    expect(box).toMatchObject({ minX: 10, minY: 20, width: 90, height: 50 });
    expect(readPngSize(exportFramePng(frame, { nodeIds: ids, size: "1x" }))).toEqual({ width: 90, height: 50 });
  });

  it("exports a node inside a rotated scaled group without clipping", () => {
    const added = addNodes(
      createEmptyDocument({ frame: { width: 512, height: 512, fill: "#ffffff" } }),
      [{ type: "rect", x: 40, y: 60, width: 40, height: 20, fill: "#111111" }],
    );
    const grouped = groupNodes(added.document, [added.nodes[0].id]);
    const rotated = updateNodes(grouped.document, [
      { id: grouped.group.id, patch: { rotation: 35, scaleX: 1.2, scaleY: 1.2 } },
    ]);
    const frame = firstFrame(rotated);
    const id = grouped.group.children[0].id;
    const box = exportCanvasBox(frame, [id]);
    expect(box.width).toBeLessThan(120);
    expect(box.height).toBeLessThan(120);
    const png = exportFramePng(frame, { nodeIds: [id], size: "1x", transparent: true });
    const size = readPngSize(png);
    expect(size.width).toBe(Math.max(1, Math.round(box.width)));
    expect(size.height).toBe(Math.max(1, Math.round(box.height)));
    expect(size.width).toBeGreaterThan(20);
    expect(size.width).toBeLessThan(120);
    expect(size.height).toBeLessThan(120);
    const ink = opaqueBounds(png);
    expect(ink.width).toBeGreaterThan(size.width - 4);
    expect(ink.height).toBeGreaterThan(size.height - 4);
  });
});

describe("selection export CLI", () => {
  it("exports --ids at 1x and 64w", async () => {
    const dir = await tempDir("ld-sel-cli-");
    const file = path.join(dir, "icon.design.json");
    const { document, nodes } = iconDoc();
    await saveDocumentFile(file, document);
    const out = path.join(dir, "icon.png");
    const r = JSON.parse(
      (await runCli(["export-png", file, "--out", out, "--ids", nodes[0].id, "--size", "1x"])).stdout,
    ) as { width: number; height: number; scale: number };
    expect(r).toMatchObject({ width: 100, height: 80, scale: 1 });
    expect(readPngSize(await readFile(out))).toEqual({ width: 100, height: 80 });

    const w = JSON.parse(
      (await runCli(["export-png", file, "--out", path.join(dir, "w.png"), "--ids", nodes[0].id, "--size", "64w"]))
        .stdout,
    ) as { width: number; height: number };
    expect(w).toMatchObject({ width: 64, height: 51 });
    await expect(runCli(["export-png", file, "--out", out, "--nodes", nodes[0].id])).rejects.toThrow(/uses --ids/);

    const ops = await exportPngOp(file, path.join(dir, "ops.png"), { ids: [nodes[0].id], size: "1x" });
    expect(ops).toMatchObject({ width: 100, height: 80 });
  });
});
