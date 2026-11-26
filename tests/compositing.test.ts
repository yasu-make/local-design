import { describe, expect, it } from "vitest";
import { addNodes, createEmptyDocument, firstFrame, updateFrame } from "../src/core/document.js";
import { exportCanvasBox } from "../src/core/export-bounds.js";
import { exportFramePngResult } from "../src/core/png.js";
import { frameToSvg } from "../src/core/svg.js";
import type { AddNodeInput, DesignDocument, Frame, FrameInput } from "../src/core/types.js";
import { pngDataUrl, pngPixel, rgbaPng } from "./helpers.js";

function frameWith(nodes: AddNodeInput[], frame: FrameInput = {}): { doc: DesignDocument; frame: Frame } {
  const { document } = addNodes(createEmptyDocument({ frame: { width: 200, height: 100, fill: "#ffffff", ...frame } }), nodes);
  return { doc: document, frame: firstFrame(document) };
}

function png(frame: Frame, transparent = false): Buffer {
  return exportFramePngResult(frame, { transparent }).png;
}

const FADE = { type: "linear" as const, angle: 0, stops: [{ offset: 0, color: "#ffffffff" }, { offset: 1, color: "#ffffff00" }] };

describe("soft mask", () => {
  const masked = (mask: "alpha" | "luminance", maskFill: AddNodeInput["fill"]) =>
    frameWith(
      [
        {
          type: "group",
          mask,
          children: [
            { type: "rect", width: 200, height: 100, fill: maskFill },
            { type: "rect", width: 200, height: 100, fill: "#ff0000" },
          ],
        },
      ],
      { fill: null },
    ).frame;

  it("alpha mask fades children along a gradient instead of a hard cut", () => {
    const out = png(masked("alpha", FADE), true);
    const left = pngPixel(out, 5, 50);
    const mid = pngPixel(out, 100, 50);
    const right = pngPixel(out, 195, 50);
    expect(left.a).toBeGreaterThan(230);
    expect(mid.a).toBeGreaterThan(90);
    expect(mid.a).toBeLessThan(170);
    expect(right.a).toBeLessThan(20);
    expect(mid.r).toBeGreaterThan(200);
  });

  it("the mask shape itself is not painted", () => {
    const out = png(masked("alpha", "#00ff00"), true);
    const center = pngPixel(out, 100, 50);
    expect(center.g).toBeLessThan(30);
    expect(center.r).toBeGreaterThan(220);
  });

  it("luminance mask uses brightness (black hides)", () => {
    const dark = { type: "linear" as const, angle: 0, stops: [{ offset: 0, color: "#ffffff" }, { offset: 1, color: "#000000" }] };
    const out = png(masked("luminance", dark), true);
    expect(pngPixel(out, 5, 50).a).toBeGreaterThan(230);
    expect(pngPixel(out, 195, 50).a).toBeLessThan(20);
  });

  it("selection bounds follow the mask shape like clip", () => {
    const { frame } = frameWith([
      {
        type: "group",
        mask: "alpha",
        children: [
          { type: "rect", x: 10, y: 10, width: 50, height: 40, fill: FADE },
          { type: "rect", width: 200, height: 100, fill: "#ff0000" },
        ],
      },
    ]);
    const box = exportCanvasBox(frame, [frame.children[0].id]);
    expect(box).toMatchObject({ minX: 10, minY: 10, width: 50, height: 40 });
  });
});

describe("color adjust", () => {
  const swatch = (adjust: AddNodeInput["adjust"], fill = "#808080") =>
    png(frameWith([{ type: "rect", width: 200, height: 100, fill, adjust }]).frame);

  it("brightness lifts every channel", () => {
    const out = pngPixel(swatch({ brightness: 0.25 }), 100, 50);
    expect(out.r).toBeGreaterThan(180);
    expect(out.r).toBeLessThan(205);
  });

  it("contrast pushes away from mid gray", () => {
    const light = pngPixel(swatch({ contrast: 1 }, "#c0c0c0"), 100, 50);
    const dark = pngPixel(swatch({ contrast: 1 }, "#404040"), 100, 50);
    expect(light.r).toBeGreaterThan(240);
    expect(dark.r).toBeLessThan(15);
  });

  it("saturation -1 is grayscale", () => {
    const out = pngPixel(swatch({ saturation: -1 }, "#ff0000"), 100, 50);
    expect(Math.abs(out.r - out.g)).toBeLessThan(4);
    expect(Math.abs(out.g - out.b)).toBeLessThan(4);
  });

  it("hue rotates colors", () => {
    const out = pngPixel(swatch({ hue: 120 }, "#ff0000"), 100, 50);
    expect(out.g).toBeGreaterThan(out.r);
  });

  it("tint mixes toward a color", () => {
    const out = pngPixel(swatch({ tint: { color: "#0000ff", amount: 0.5 } }, "#ff0000"), 100, 50);
    expect(out.r).toBeGreaterThan(110);
    expect(out.r).toBeLessThan(145);
    expect(out.b).toBeGreaterThan(110);
  });

  it("frame adjust grades the background and all nodes; vignette darkens corners only", () => {
    const base = frameWith([{ type: "rect", x: 50, y: 25, width: 100, height: 50, fill: "#ff0000" }], { fill: "#ffffff" });
    const doc = updateFrame(base.doc, base.frame.id, {
      adjust: { saturation: -1 },
      vignette: { amount: 1, size: 0.7 },
    });
    const frame = firstFrame(doc);
    const out = png(frame);
    const center = pngPixel(out, 100, 50);
    expect(Math.abs(center.r - center.g)).toBeLessThan(4);
    expect(pngPixel(out, 1, 1).r).toBeLessThan(40);
    expect(pngPixel(out, 100, 4).r).toBeGreaterThan(150);
    expect(frameToSvg(frame)).toContain('data-frame-vignette="true"');
  });
});

describe("image fit and corners", () => {
  // 40×20: left half red, right half blue
  const src = pngDataUrl(rgbaPng(40, 20, (x) => (x < 20 ? [255, 0, 0, 255] : [0, 0, 255, 255])));
  const image = (extra: Partial<AddNodeInput>) =>
    png(frameWith([{ type: "image", src, width: 100, height: 100, ...extra }], { fill: null }).frame, true);

  it("fill stretches (default)", () => {
    const out = image({});
    expect(pngPixel(out, 5, 5).a).toBe(255);
    expect(pngPixel(out, 25, 50).r).toBe(255);
  });

  it("cover fills the box and crops the overflow", () => {
    const out = image({ fit: "cover" });
    expect(pngPixel(out, 2, 2).a).toBe(255);
    expect(pngPixel(out, 102, 50).a).toBe(0);
    expect(pngPixel(out, 25, 50).r).toBe(255);
    expect(pngPixel(out, 75, 50).b).toBe(255);
  });

  it("contain letterboxes", () => {
    const out = image({ fit: "contain" });
    expect(pngPixel(out, 50, 10).a).toBe(0);
    expect(pngPixel(out, 50, 50).a).toBe(255);
  });

  it("cornerRadius rounds the corners", () => {
    const out = image({ cornerRadius: 30 });
    expect(pngPixel(out, 2, 2).a).toBe(0);
    expect(pngPixel(out, 50, 2).a).toBe(255);
  });
});
