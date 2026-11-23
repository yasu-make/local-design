import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  addFrame,
  addNodes,
  booleanNodes,
  createEmptyDocument,
  createNodeFromInput,
  deleteFrame,
  duplicateNodes,
  firstFrame,
  framePlacementToRight,
  groupNodes,
  uniqueFrameName,
  updateFrame,
  updateNodes,
} from "../src/core/document.js";
import { exportAllFrames } from "../src/core/export-batch.js";
import { loadDocumentFile, saveDocumentFile } from "../src/core/io.js";
import { exportDocumentPng, exportFramePng } from "../src/core/png.js";
import { parseDocument } from "../src/core/schema.js";
import { documentFrameToSvg, frameToSvg } from "../src/core/svg.js";
import { PNG } from "pngjs";
import { DEFAULTS } from "../src/constants.js";
import { pngPixel, ROOT, TINY_RED_PNG } from "./helpers.js";

function opaqueRedPng(size = 16): Buffer {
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

describe("bug A: no default stroke", () => {
  it("gives every new node type stroke null unless set", () => {
    for (const type of ["rect", "ellipse", "line", "path", "text"] as const) {
      const node = createNodeFromInput(
        type === "text" ? { type } : type === "path" ? { type, d: "M 0 0 L 10 10" } : { type },
      );
      expect(node.stroke, type).toBeNull();
    }
    const image = createNodeFromInput({ type: "image", src: TINY_RED_PNG });
    expect(image.stroke).toBeNull();
    const group = createNodeFromInput({ type: "group" });
    expect(group.stroke).toBeNull();
  });

  it("keeps an explicit stroke", () => {
    const pathNode = createNodeFromInput({ type: "path", d: "M 0 0 L 8 8", stroke: "#111111", strokeWidth: 4 });
    expect(pathNode.stroke).toBe("#111111");
    expect(pathNode.strokeWidth).toBe(4);
  });
});

describe("bug B: frame size, background, no extra default frame", () => {
  it("creates a 512x512 transparent frame instead of 800x600 white", () => {
    const doc = createEmptyDocument({
      name: "icon",
      frame: { width: 512, height: 512, fill: null, name: "Icon" },
    });
    const frame = firstFrame(doc);
    expect(frame.width).toBe(512);
    expect(frame.height).toBe(512);
    expect(frame.fill).toBeNull();
    expect(frame.name).toBe("Icon");
    expect(doc.pages[0].frames).toHaveLength(1);
  });

  it("can create a document with no frames", () => {
    const empty = createEmptyDocument({ name: "empty", frame: false });
    expect(empty.pages[0].frames).toHaveLength(0);
    const added = addFrame(empty, { name: "Mine", width: 256, height: 256, fill: "#000000" });
    expect(added.document.pages[0].frames).toHaveLength(1);
    expect(added.frame.width).toBe(256);
    expect(added.frame.fill).toBe("#000000");
  });

  it("updates frame width height and fill including null", () => {
    const doc = createEmptyDocument();
    const id = firstFrame(doc).id;
    const next = updateFrame(doc, id, { width: 100, height: 120, fill: null });
    const frame = firstFrame(next);
    expect(frame.width).toBe(100);
    expect(frame.height).toBe(120);
    expect(frame.fill).toBeNull();
  });

  it("adds a uniquely named frame to the right and refuses to delete the last one", () => {
    const doc = createEmptyDocument();
    const first = firstFrame(doc);
    expect(uniqueFrameName(doc)).toBe("Frame 2");
    expect(framePlacementToRight(doc)).toEqual({ x: first.x + first.width + DEFAULTS.frameGap, y: first.y });
    const added = addFrame(doc, { name: uniqueFrameName(doc), ...framePlacementToRight(doc) });
    expect(added.frame.name).toBe("Frame 2");
    expect(added.frame.x).toBe(first.x + first.width + DEFAULTS.frameGap);
    const renamed = updateFrame(added.document, added.frame.id, { name: "Banner" });
    expect(renamed.pages[0].frames[1].name).toBe("Banner");
    const remaining = deleteFrame(renamed, added.frame.id);
    expect(remaining.pages[0].frames).toHaveLength(1);
    expect(() => deleteFrame(remaining, first.id)).toThrow(/last frame/);
  });
});

describe("bug C: relative image src", () => {
  it("embeds a relative image so export is not blank", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "ld-img-"));
    const file = path.join(dir, "doc.design.json");
    const pngPath = path.join(dir, "dot.png");
    await writeFile(pngPath, opaqueRedPng(16));
    let doc = createEmptyDocument({ frame: { width: 16, height: 16, fill: "#00ff00" } });
    doc = addNodes(doc, [{ type: "image", x: 0, y: 0, width: 16, height: 16, src: "dot.png" }]).document;
    await saveDocumentFile(file, doc);
    const loaded = await loadDocumentFile(file);
    const { embedFrameImages } = await import("../src/core/images.js");
    const embedded = await embedFrameImages(firstFrame(loaded), file);
    expect(embedded.children[0].type).toBe("image");
    if (embedded.children[0].type === "image") {
      expect(embedded.children[0].src.startsWith("data:image/png")).toBe(true);
    }
    const png = exportFramePng(embedded, { transparent: false });
    const pixel = pngPixel(png, 8, 8);
    expect(pixel.r).toBeGreaterThan(200);
    expect(pixel.g).toBeLessThan(40);
    expect(pixel.b).toBeLessThan(40);
  });
});

describe("bug D: path stroke is not clipped to the node box", () => {
  it("paints stroke pixels outside the path bounding box", () => {
    const doc = createEmptyDocument({ frame: { width: 80, height: 80, fill: "#ffffff" } });
    const withPath = addNodes(doc, [
      {
        type: "path",
        x: 20,
        y: 20,
        width: 40,
        height: 40,
        d: "M 0 0 H 40 V 40 H 0 Z",
        fill: "#0000ff",
        stroke: "#ff0000",
        strokeWidth: 12,
        strokeAlign: "center",
      },
    ]).document;
    const png = exportDocumentPng(withPath);
    const outside = pngPixel(png, 14, 40);
    expect(outside.r).toBeGreaterThan(180);
    expect(outside.b).toBeLessThan(80);
    const inside = pngPixel(png, 40, 40);
    expect(inside.b).toBeGreaterThan(180);
  });
});

describe("bug E: line coordinates and default position", () => {
  it("defaults x,y to 0 so local line endpoints match parent space", () => {
    const node = createNodeFromInput({ type: "line", x1: 10, y1: 20, x2: 80, y2: 90, stroke: "#111111" });
    expect(node.x).toBe(0);
    expect(node.y).toBe(0);
    if (node.type !== "line") throw new Error("expected line");
    expect(node.x1).toBe(10);
    expect(node.y1).toBe(20);
    expect(node.x2).toBe(80);
    expect(node.y2).toBe(90);
  });
});

describe("feature: gradients", () => {
  it("validates linear and radial fills and emits SVG gradients", () => {
    const linear = {
      type: "linear" as const,
      angle: 0,
      stops: [
        { offset: 0, color: "#ff0000" },
        { offset: 1, color: "#0000ff" },
      ],
    };
    const radial = {
      type: "radial" as const,
      cx: 0.3,
      cy: 0.3,
      r: 0.8,
      stops: [
        { offset: 0, color: "#ffffff" },
        { offset: 1, color: "#003366" },
      ],
    };
    let doc = createEmptyDocument({ frame: { width: 120, height: 60, fill: "#ffffff" } });
    doc = addNodes(doc, [
      { type: "rect", x: 0, y: 0, width: 60, height: 60, fill: linear, stroke: null },
      { type: "ellipse", x: 60, y: 0, width: 60, height: 60, fill: radial, stroke: null },
    ]).document;
    expect(() => parseDocument(doc)).not.toThrow();
    const svg = documentFrameToSvg(doc);
    expect(svg).toContain("<linearGradient");
    expect(svg).toContain("<radialGradient");
    expect(svg).toContain("stop-color");
    const png = exportDocumentPng(doc);
    const left = pngPixel(png, 4, 30);
    const right = pngPixel(png, 56, 30);
    expect(left.r).toBeGreaterThan(right.r);
    expect(right.b).toBeGreaterThan(left.b);
  });
});

describe("feature: effects", () => {
  it("emits SVG filters for drop shadow, glow, inner shadow", () => {
    let doc = createEmptyDocument({ frame: { width: 80, height: 80, fill: "#ffffff" } });
    doc = addNodes(doc, [
      {
        type: "rect",
        x: 16,
        y: 12,
        width: 32,
        height: 32,
        fill: "#3366ff",
        effects: [
          { type: "dropShadow", x: 0, y: 8, blur: 4, color: "#000000", opacity: 0.6 },
          { type: "outerGlow", blur: 6, spread: 1, color: "#66ccff", opacity: 0.8 },
          { type: "innerShadow", x: 0, y: 3, blur: 3, color: "#000000", opacity: 0.4 },
        ],
      },
    ]).document;
    const svg = documentFrameToSvg(doc);
    expect(svg).toContain("<filter");
    expect(svg).toContain("feGaussianBlur");
    expect(svg).toContain("feOffset");
    const png = exportDocumentPng(doc);
    const below = pngPixel(png, 32, 46);
    expect(below.r + below.g + below.b).toBeLessThan(250 * 3);
  });
});

describe("feature: stroke alignment and group outline", () => {
  it("uses outside stroke so pixels sit outside the fill", () => {
    const doc = addNodes(createEmptyDocument({ frame: { width: 80, height: 80, fill: "#ffffff" } }), [
      {
        type: "rect",
        x: 24,
        y: 24,
        width: 32,
        height: 32,
        fill: "#0000ff",
        stroke: "#ff0000",
        strokeWidth: 8,
        strokeAlign: "outside",
        strokeLineJoin: "round",
      },
    ]).document;
    const svg = documentFrameToSvg(doc);
    expect(svg).toContain("stroke-linejoin");
    const png = exportDocumentPng(doc);
    const ring = pngPixel(png, 20, 40);
    expect(ring.r).toBeGreaterThan(150);
    const core = pngPixel(png, 40, 40);
    expect(core.b).toBeGreaterThan(150);
  });

  it("draws a group outline around the union silhouette", () => {
    let doc = createEmptyDocument({ frame: { width: 120, height: 80, fill: "#ffffff" } });
    const added = addNodes(doc, [
      { type: "ellipse", x: 16, y: 16, width: 40, height: 40, fill: "#44aaee" },
      { type: "ellipse", x: 36, y: 16, width: 40, height: 40, fill: "#44aaee" },
    ]);
    const grouped = groupNodes(added.document, added.nodes.map((node) => node.id));
    doc = updateNodes(grouped.document, [
      {
        id: grouped.group.id,
        patch: { outline: { stroke: "#222222", strokeWidth: 8, strokeLineJoin: "round" } },
      },
    ]);
    const svg = documentFrameToSvg(doc);
    expect(svg).toContain("fill-rule=\"evenodd\"");
    expect(svg).toMatch(/<path /);
    const png = exportDocumentPng(doc);
    expect(png.length).toBeGreaterThan(100);
  });
});

describe("feature: boolean and mask", () => {
  it("unions and subtracts sibling shapes into a path", () => {
    let doc = createEmptyDocument({ frame: { width: 100, height: 60, fill: "#ffffff" } });
    const added = addNodes(doc, [
      { type: "rect", x: 8, y: 8, width: 40, height: 40, fill: "#ff0000" },
      { type: "ellipse", x: 28, y: 8, width: 40, height: 40, fill: "#0000ff" },
    ]);
    const unioned = booleanNodes(added.document, added.nodes.map((node) => node.id), "union");
    expect(unioned.node.type).toBe("path");
    expect(unioned.node.d.length).toBeGreaterThan(10);
    expect(firstFrame(unioned.document).children).toHaveLength(1);

    doc = addNodes(createEmptyDocument({ frame: { width: 100, height: 60, fill: "#ffffff" } }), [
      { type: "rect", x: 8, y: 8, width: 50, height: 40, fill: "#ff0000" },
      { type: "rect", x: 30, y: 16, width: 20, height: 20, fill: "#0000ff" },
    ]).document;
    const ids = firstFrame(doc).children.map((node) => node.id);
    const subtracted = booleanNodes(doc, ids, "subtract");
    expect(subtracted.node.type).toBe("path");
    const svg = documentFrameToSvg(subtracted.document);
    expect(svg).toContain("<path");
  });

  it("clips later children with the first child when clip is true", () => {
    const doc = addNodes(createEmptyDocument({ frame: { width: 80, height: 80, fill: "#ffffff" } }), [
      {
        type: "group",
        x: 10,
        y: 10,
        width: 60,
        height: 60,
        clip: true,
        children: [
          { type: "ellipse", x: 0, y: 0, width: 60, height: 60, fill: "#000000" },
          { type: "rect", x: 0, y: 0, width: 60, height: 60, fill: "#ff0000" },
        ],
      },
    ]).document;
    const svg = documentFrameToSvg(doc);
    expect(svg).toMatch(/clipPath|clip-path/);
  });
});

describe("feature: group transform and duplicate", () => {
  it("emits group-level rotation and scale, and duplicates with offset", () => {
    let doc = createEmptyDocument({ frame: { width: 160, height: 120, fill: "#ffffff" } });
    const added = addNodes(doc, [{ type: "rect", x: 10, y: 10, width: 20, height: 16, fill: "#228822" }]);
    const grouped = groupNodes(added.document, [added.nodes[0].id]);
    doc = updateNodes(grouped.document, [
      { id: grouped.group.id, patch: { rotation: 25, scaleX: 1.2, scaleY: 0.8 } },
    ]);
    const svg = documentFrameToSvg(doc);
    expect(svg).toContain("rotate(25");
    expect(svg).toContain("scale(1.2 0.8)");
    const dup = duplicateNodes(doc, [grouped.group.id], { x: 30, y: 12 });
    expect(firstFrame(dup.document).children).toHaveLength(2);
    expect(dup.nodes[0].x).toBe(grouped.group.x + 30);
    expect(dup.nodes[0].y).toBe(grouped.group.y + 12);
    expect(dup.nodes[0].id).not.toBe(grouped.group.id);
  });
});

describe("feature: batch export", () => {
  it("writes all frames at multiple scales", async () => {
    let doc = createEmptyDocument({ frame: { name: "A", width: 40, height: 30, fill: "#eeeeee" } });
    const extra = addFrame(doc, { name: "B", width: 40, height: 30, fill: "#cccccc" });
    doc = extra.document;
    const dir = await mkdtemp(path.join(os.tmpdir(), "ld-batch-"));
    const result = await exportAllFrames(doc, {
      outDir: dir,
      formats: ["png", "svg"],
      sizes: ["1x", "2x"],
      pattern: "{name}@{size}.{ext}",
    });
    const names = result.files.map((file) => path.basename(file.outPath)).sort();
    expect(names).toEqual(["A@1x.png", "A@1x.svg", "A@2x.png", "B@1x.png", "B@1x.svg", "B@2x.png"].sort());
    const png = await readFile(path.join(dir, "A@2x.png"));
    expect(png[0]).toBe(0x89);
  });
});

describe("v0.1 fixture still loads", () => {
  it("parses the frozen v0.1 render document", async () => {
    const file = path.join(ROOT, "fixtures/render.design.json");
    const doc = await loadDocumentFile(file);
    expect(doc.version).toBe(1);
    expect(firstFrame(doc).children.map((node) => node.type).sort()).toEqual(
      ["ellipse", "image", "line", "path", "rect", "rect", "text"].sort(),
    );
    const svg = frameToSvg(firstFrame(doc));
    expect(svg).toContain("<path");
    expect(svg).toContain("rotate(20");
    const png = exportFramePng(firstFrame(doc));
    expect(png.length).toBeGreaterThan(100);
  });
});
