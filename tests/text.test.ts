import { copyFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { PNG } from "pngjs";
import pixelmatch from "pixelmatch";
import { describe, expect, it } from "vitest";
import { addNodes, createEmptyDocument, firstFrame, updateNodes } from "../src/core/document.js";
import { prepareFrameForExport } from "../src/core/export-prepare.js";
import { exportCanvasBox } from "../src/core/export-bounds.js";
import { loadDocumentFile, saveDocumentFile } from "../src/core/io.js";
import { addNodesOp, exportPngOp, updateNodesOp } from "../src/core/ops.js";
import { exportFramePngResult } from "../src/core/png.js";
import { frameToSvg } from "../src/core/svg.js";
import { measureFrameTexts } from "../src/core/text-measure.js";
import type { AddNodeInput, DesignDocument, Frame, TextNode } from "../src/core/types.js";
import { pngPixel, ROOT, tempDir } from "./helpers.js";

type Ink = { minX: number; minY: number; maxX: number; maxY: number };

/** Bounding box of pixels whose color differs from the background (alpha or rgb). */
function inkBox(png: Buffer, background?: [number, number, number]): Ink | null {
  const { data, width, height } = PNG.sync.read(png);
  let box: Ink | null = null;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      const ink = background
        ? Math.abs(data[i] - background[0]) + Math.abs(data[i + 1] - background[1]) + Math.abs(data[i + 2] - background[2]) > 60
        : data[i + 3] > 40;
      if (!ink) continue;
      box = box
        ? { minX: Math.min(box.minX, x), minY: Math.min(box.minY, y), maxX: Math.max(box.maxX, x + 1), maxY: Math.max(box.maxY, y + 1) }
        : { minX: x, minY: y, maxX: x + 1, maxY: y + 1 };
    }
  }
  return box;
}

function docWith(nodes: AddNodeInput[], size = { width: 800, height: 400 }): { doc: DesignDocument; frame: Frame } {
  const base = createEmptyDocument({ frame: { ...size, fill: "#ffffff" } });
  const { document } = addNodes(base, nodes);
  return { doc: document, frame: firstFrame(document) };
}

function render(frame: Frame, options: { ids?: string[]; transparent?: boolean } = {}): Buffer {
  const prepared = structuredClone(frame);
  measureFrameTexts(prepared);
  return exportFramePngResult(prepared, { nodeIds: options.ids, transparent: options.transparent }).png;
}

/** Font-independent floor for 5 heavy caps: any real face is wider than 2em and taller than 0.5em. */
const MIN_TITLE_WIDTH = 200;
const MIN_TITLE_HEIGHT = 50;

const TITLE: AddNodeInput = {
  type: "text",
  content: "HELLO",
  fontFamily: "sans-serif",
  fontSize: 100,
  fontWeight: 900,
  fill: "#ffcc00",
  x: 100,
  y: 100,
};

describe("text measurement", () => {
  it("sizes text to its resvg ink box instead of 160×24", () => {
    const { frame } = docWith([TITLE]);
    measureFrameTexts(frame);
    const text = frame.children[0] as TextNode;
    expect(text.metrics).toBeDefined();
    const [minX, minY, maxX, maxY] = text.metrics!.box;
    expect(maxX - minX).toBeGreaterThan(MIN_TITLE_WIDTH);
    expect(maxY - minY).toBeGreaterThan(MIN_TITLE_HEIGHT);
    expect(text.width).toBeCloseTo(maxX, 1);
    expect(text.height).toBeCloseTo(maxY, 1);

    const ink = inkBox(render(frame, { transparent: true }))!;
    expect(Math.abs(ink.minX - (100 + minX))).toBeLessThanOrEqual(2);
    expect(Math.abs(ink.maxX - (100 + maxX))).toBeLessThanOrEqual(2);
    expect(Math.abs(ink.minY - (100 + minY))).toBeLessThanOrEqual(2);
    expect(Math.abs(ink.maxY - (100 + maxY))).toBeLessThanOrEqual(2);
  });

  it("exports only the glyphs (plus stroke) when ids selects a text node", () => {
    const { frame } = docWith([{ ...TITLE, stroke: "#000000", strokeWidth: 10 }]);
    const id = frame.children[0].id;
    const png = render(frame, { ids: [id] });
    const { width, height } = PNG.sync.read(png);
    const prepared = structuredClone(frame);
    measureFrameTexts(prepared);
    const [minX, minY, maxX, maxY] = (prepared.children[0] as TextNode).metrics!.box;
    // stroke center: 5px outside on each side
    expect(Math.abs(width - (maxX - minX + 10))).toBeLessThanOrEqual(2);
    expect(Math.abs(height - (maxY - minY + 10))).toBeLessThanOrEqual(2);
    const ink = inkBox(png)!;
    expect(ink.minX).toBeLessThanOrEqual(2);
    expect(ink.maxX).toBeGreaterThanOrEqual(width - 2);
  });

  it("rotates text around the middle of its glyphs", () => {
    const flat = docWith([TITLE]).frame;
    const turned = docWith([{ ...TITLE, rotation: 180 }]).frame;
    const a = inkBox(render(flat, { transparent: true }))!;
    const b = inkBox(render(turned, { transparent: true }))!;
    expect(Math.abs((a.minX + a.maxX) / 2 - (b.minX + b.maxX) / 2)).toBeLessThanOrEqual(2);
    expect(Math.abs((a.minY + a.maxY) / 2 - (b.minY + b.maxY) / 2)).toBeLessThanOrEqual(2);
  });

  it("keeps a group's drop shadow outside the old 160×24 box", () => {
    const { frame } = docWith([
      {
        type: "group",
        x: 100,
        y: 100,
        effects: [{ type: "dropShadow", x: 0, y: 30, blur: 0, color: "#ff0000", opacity: 1 }],
        children: [{ ...TITLE, x: 0, y: 0 }],
      },
    ]);
    const png = render(frame);
    const red = inkBox(png, [255, 255, 255])!;
    // Glyph bottoms are ~100px below the group origin; the shadow is 30px lower still.
    expect(red.maxY).toBeGreaterThan(100 + 100 + 20);
  });

  it("re-measures on save and records the size in the file", async () => {
    const dir = await tempDir();
    const file = path.join(dir, "t.design.json");
    await saveDocumentFile(file, createEmptyDocument());
    const added = await addNodesOp(file, [{ ...TITLE }]);
    const id = added.ids[0].id;
    let text = firstFrame(await loadDocumentFile(file)).children[0] as TextNode;
    const width = text.width;
    expect(text.metrics?.key).toBeTruthy();
    expect(width).toBeGreaterThan(MIN_TITLE_WIDTH);
    await updateNodesOp(file, [{ id, patch: { content: "HELLO HELLO" } }]);
    text = firstFrame(await loadDocumentFile(file)).children[0] as TextNode;
    expect(text.width).toBeGreaterThan(width * 1.7);
  });
});

describe("text stroke", () => {
  const STEM: AddNodeInput = {
    type: "text",
    content: "l",
    fontFamily: "sans-serif",
    fontSize: 200,
    fontWeight: 400,
    fill: "#ffffff",
    stroke: "#000000",
    strokeWidth: 24,
    x: 100,
    y: 40,
  };

  function stemCenterPixel(input: AddNodeInput) {
    const { frame } = docWith([input]);
    const prepared = structuredClone(frame);
    measureFrameTexts(prepared);
    const [minX, minY, maxX, maxY] = (prepared.children[0] as TextNode).metrics!.box;
    const png = exportFramePngResult(prepared, { transparent: true }).png;
    return pngPixel(png, Math.round(100 + (minX + maxX) / 2), Math.round(40 + (minY + maxY) / 2));
  }

  it("draws the stroke behind the fill so letters are not eaten", () => {
    const { frame } = docWith([STEM]);
    expect(frameToSvg(frame)).toContain('paint-order="stroke"');
    const center = stemCenterPixel(STEM);
    expect(center.r).toBeGreaterThan(200);
  });

  it("strokeAlign outside shows the full width outside the glyph", () => {
    const center = frameToSvg(docWith([STEM]).frame);
    const outside = frameToSvg(docWith([{ ...STEM, strokeAlign: "outside" }]).frame);
    expect(center).toContain('stroke-width="24"');
    expect(outside).toContain('stroke-width="48"');
    expect(stemCenterPixel({ ...STEM, strokeAlign: "outside" }).r).toBeGreaterThan(200);
  });

  it("strokeAlign inside keeps the stroke within the glyph", () => {
    const { frame } = docWith([{ ...STEM, strokeAlign: "inside", strokeWidth: 4 }]);
    const ink = inkBox(render(frame, { transparent: true }))!;
    const plain = inkBox(render(docWith([{ ...STEM, stroke: null }]).frame, { transparent: true }))!;
    expect(Math.abs(ink.minX - plain.minX)).toBeLessThanOrEqual(1);
    expect(Math.abs(ink.maxX - plain.maxX)).toBeLessThanOrEqual(1);
  });

  it("one node with an outerStroke matches the old three stacked text layers", () => {
    const base = { ...TITLE, x: 40, y: 40, strokeLineJoin: "round" as const };
    const stacked = docWith([
      { ...base, fill: "#b8fff4", stroke: "#b8fff4", strokeWidth: 46 },
      { ...base, fill: "#ffe14d", stroke: "#1b1033", strokeWidth: 26 },
      { ...base, fill: "#ffe14d" },
    ]).frame;
    const single = docWith([
      {
        ...base,
        fill: "#ffe14d",
        stroke: "#1b1033",
        strokeWidth: 26,
        effects: [{ type: "outerStroke", width: 23, color: "#b8fff4" }],
      },
    ]).frame;
    const a = PNG.sync.read(render(stacked));
    const b = PNG.sync.read(render(single));
    const diff = pixelmatch(a.data, b.data, undefined, a.width, a.height, { threshold: 0.1 });
    expect(diff).toBe(0);
  });
});

describe("text layout", () => {
  it("textAlign center lines up line centers", () => {
    const { frame } = docWith([{ ...TITLE, content: "WWWWWW\nI", textAlign: "center", fill: "#000000" }]);
    measureFrameTexts(frame);
    const text = frame.children[0] as TextNode;
    expect(text.metrics!.lineX[1]).toBeGreaterThan(100);
    const svg = frameToSvg(frame);
    expect(svg).toContain(`<tspan x="${text.metrics!.lineX[1]}" y="220">I</tspan>`);
  });

  it("textAlign right moves short lines to the right edge", () => {
    const left = docWith([{ ...TITLE, content: "WWWW\nI" }]).frame;
    const right = docWith([{ ...TITLE, content: "WWWW\nI", textAlign: "right" }]).frame;
    const lone = docWith([{ ...TITLE, content: "I" }]).frame;
    measureFrameTexts(left);
    measureFrameTexts(right);
    measureFrameTexts(lone);
    const l = (left.children[0] as TextNode).metrics!;
    const r = (right.children[0] as TextNode).metrics!;
    const i = (lone.children[0] as TextNode).metrics!;
    expect(l.lineX[1]).toBe(0);
    expect(r.lineX[0]).toBe(0);
    // The short line moves past the middle of the long line...
    expect(r.lineX[1]).toBeGreaterThan(l.lineX[1] + (l.box[2] - l.box[0]) / 2);
    // ...and its glyph ends at the long line's right edge (up to side-bearing differences).
    expect(Math.abs(r.lineX[1] + i.box[2] - r.box[2])).toBeLessThanOrEqual(10);
    expect(r.box[2]).toBeCloseTo(l.box[2], 0);
  });

  it("lineHeight spaces the baselines", () => {
    const { frame } = docWith([{ ...TITLE, content: "A\nB", lineHeight: 2 }]);
    expect(frameToSvg(frame)).toContain('y="300">B</tspan>');
    measureFrameTexts(frame);
    expect((frame.children[0] as TextNode).metrics!.box[3]).toBeGreaterThan(290);
  });

  it("letterSpacing widens the measured box", () => {
    const tight = docWith([TITLE]).frame;
    const loose = docWith([{ ...TITLE, letterSpacing: 30 }]).frame;
    measureFrameTexts(tight);
    measureFrameTexts(loose);
    const w = (frame: Frame) => (frame.children[0] as TextNode).width;
    expect(w(loose) - w(tight)).toBeGreaterThan(100);
    expect(frameToSvg(loose)).toContain('letter-spacing="30"');
  });

  it("textPath lays glyphs along a curve and measures them there", () => {
    const ARC_TEXT: AddNodeInput = { type: "text", content: "ALONG THE ARC", fontSize: 40, fill: "#000000" };
    const flat = docWith([ARC_TEXT]).frame;
    const { frame } = docWith([
      { ...ARC_TEXT, textAlign: "center", textPath: { d: "M 0 200 Q 300 -100 600 200" } },
    ]);
    const svg = frameToSvg(frame);
    expect(svg).toMatch(/<textPath href="#tpath_\d+" startOffset="50%">ALONG THE ARC<\/textPath>/);
    measureFrameTexts(frame);
    const [minX, minY, maxX, maxY] = (frame.children[0] as TextNode).metrics!.box;
    expect(maxX - minX).toBeGreaterThan(200);
    measureFrameTexts(flat);
    const [, flatMinY, , flatMaxY] = (flat.children[0] as TextNode).metrics!.box;
    // Glyphs climb and fall with the curve, so the box is clearly taller than one flat line.
    expect(maxY - minY).toBeGreaterThan((flatMaxY - flatMinY) * 1.4);
    const ink = inkBox(render(frame, { transparent: true }))!;
    expect(Math.abs(ink.minY - minY)).toBeLessThanOrEqual(3);
  });

  it("estimates a box before resvg measures (editor path)", () => {
    const { doc } = docWith([TITLE]);
    const text = firstFrame(doc).children[0] as TextNode;
    expect(text.width).toBeGreaterThan(200);
    const updated = updateNodes(doc, [{ id: text.id, patch: { content: "HI" } }]);
    expect((firstFrame(updated).children[0] as TextNode).width).toBeLessThan(text.width);
  });
});

const CODICON = path.join(ROOT, "node_modules/playwright-core/lib/vite/traceViewer/codicon.DCmgc-ay.ttf");

describe("document fonts", () => {
  it.skipIf(!existsSync(CODICON))("loads .ttf files next to the document", async () => {
    const dir = await tempDir();
    const file = path.join(dir, "f.design.json");
    const doc = docWith([
      { type: "text", content: "", fontFamily: "codicon", fontSize: 64, fill: "#000000", x: 20, y: 20 },
    ]).doc;
    await saveDocumentFile(file, doc);
    const out = path.join(dir, "without.png");
    await exportPngOp(file, out, {});
    await copyFile(CODICON, path.join(dir, "codicon.ttf"));
    const outWith = path.join(dir, "with.png");
    await exportPngOp(file, outWith, {});
    const { readFile } = await import("node:fs/promises");
    const before = inkBox(await readFile(out), [255, 255, 255]);
    const after = inkBox(await readFile(outWith), [255, 255, 255])!;
    expect(after).not.toBeNull();
    // Private-use codepoints only draw with the document's font.
    expect(before === null || before.maxX - before.minX < (after.maxX - after.minX) * 0.8 || before.maxY !== after.maxY).toBe(true);
  });

  it("export of ids uses measured bounds even for documents saved before measuring", async () => {
    const dir = await tempDir();
    const file = path.join(dir, "legacy.design.json");
    const { doc } = docWith([TITLE]);
    const text = firstFrame(doc).children[0] as TextNode;
    text.width = 160;
    text.height = 24;
    delete text.metrics;
    await writeFile(file, JSON.stringify(doc));
    const prepared = await prepareFrameForExport(firstFrame(doc), file);
    const box = exportCanvasBox(prepared.frame, [text.id]);
    expect(box.width).toBeGreaterThan(MIN_TITLE_WIDTH);
    expect(box.height).toBeGreaterThan(MIN_TITLE_HEIGHT);
  });
});
