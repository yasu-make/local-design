import { describe, expect, it } from "vitest";
import { PNG } from "pngjs";
import {
  addNodes,
  createEmptyDocument,
  createNodeFromInput,
  firstFrame,
  groupNodes,
  updateNodes,
} from "../src/core/document.js";
import { exportDocumentPng, rasterizeSvg } from "../src/core/png.js";
import { documentFrameToSvg } from "../src/core/svg.js";
import { drawnBoxInParent, nodePivot } from "../src/core/transform.js";
import { pngPixel } from "./helpers.js";
import type { AddNodeInput, DesignDocument, DropShadowEffect } from "../src/core/types.js";

function starPath(cx: number, cy: number, outer: number, inner: number, tips: number): string {
  const points: string[] = [];
  for (let i = 0; i < tips * 2; i += 1) {
    const radius = i % 2 === 0 ? outer : inner;
    const angle = -Math.PI / 2 + (i * Math.PI) / tips;
    points.push(`${cx + radius * Math.cos(angle)} ${cy + radius * Math.sin(angle)}`);
  }
  return `M ${points[0]} L ${points.slice(1).join(" L ")} Z`;
}

function readPng(buffer: Buffer): PNG {
  return PNG.sync.read(buffer);
}

function isDark(r: number, g: number, b: number, max = 55): boolean {
  return r < max && g < max && b < max;
}

function countDark(
  png: PNG,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  max = 55,
): number {
  let n = 0;
  for (let y = y0; y <= y1; y += 1) {
    for (let x = x0; x <= x1; x += 1) {
      const idx = (png.width * y + x) * 4;
      if (isDark(png.data[idx], png.data[idx + 1], png.data[idx + 2], max)) n += 1;
    }
  }
  return n;
}

function darkCentroid(
  png: PNG,
  max = 80,
): { x: number; y: number; n: number } {
  let n = 0;
  let sx = 0;
  let sy = 0;
  for (let y = 0; y < png.height; y += 1) {
    for (let x = 0; x < png.width; x += 1) {
      const idx = (png.width * y + x) * 4;
      if (png.data[idx] < max && png.data[idx + 1] < max && png.data[idx + 2] < max && png.data[idx + 3] > 40) {
        n += 1;
        sx += x;
        sy += y;
      }
    }
  }
  return { x: n ? sx / n : 0, y: n ? sy / n : 0, n };
}

function countDarkerThan(
  withFx: PNG,
  without: PNG,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  delta = 18,
): number {
  let n = 0;
  for (let y = y0; y <= y1; y += 1) {
    for (let x = x0; x <= x1; x += 1) {
      const i = (withFx.width * y + x) * 4;
      const sumFx = withFx.data[i] + withFx.data[i + 1] + withFx.data[i + 2];
      const sumBase = without.data[i] + without.data[i + 1] + without.data[i + 2];
      if (sumFx + delta * 3 < sumBase) n += 1;
    }
  }
  return n;
}

function outlinePatch(detail: boolean) {
  return {
    stroke: "#111111",
    strokeWidth: 10,
    strokeLineJoin: "round" as const,
    detail,
    detailWidth: 4,
  };
}

function lockDoc(detail: boolean): DesignDocument {
  const added = addNodes(createEmptyDocument({ frame: { width: 160, height: 180, fill: "#ffffff" } }), [
    { type: "rect", name: "leg-l", x: 30, y: 12, width: 24, height: 96, fill: "#2a2a2a" },
    { type: "rect", name: "leg-r", x: 106, y: 12, width: 24, height: 96, fill: "#2a2a2a" },
    { type: "rect", name: "body", x: 24, y: 72, width: 112, height: 84, fill: "#f2c94c" },
  ]);
  const grouped = groupNodes(
    added.document,
    added.nodes.map((node) => node.id),
  );
  return updateNodes(grouped.document, [
    { id: grouped.group.id, patch: { outline: outlinePatch(detail) } },
  ]);
}

function coinDoc(opts: { clipShadow: boolean; starShadow: boolean }): DesignDocument {
  return addNodes(createEmptyDocument({ frame: { width: 160, height: 160, fill: "#ffffff" } }), [
    {
      type: "group",
      outline: { stroke: "#111111", strokeWidth: 12, strokeLineJoin: "round", detail: true, detailWidth: 4 },
      children: [
        {
          type: "group",
          clip: true,
          effects: opts.clipShadow
            ? [{ type: "dropShadow", x: 3, y: 7, blur: 3, color: "#000000", opacity: 1 }]
            : [],
          children: [
            { type: "ellipse", x: 20, y: 16, width: 120, height: 120, fill: "#ffffff" },
            { type: "ellipse", x: 20, y: 16, width: 120, height: 120, fill: "#e8c547" },
          ],
        },
        {
          type: "path",
          x: 0,
          y: 0,
          d: starPath(80, 62, 22, 9, 5),
          fill: "#fff4c2",
          role: "decor",
          effects: opts.starShadow
            ? [{ type: "dropShadow", x: 3, y: 7, blur: 3, color: "#000000", opacity: 1 }]
            : [],
        },
      ],
    },
  ]).document;
}

describe("trial5 A: outer outline stays behind children", () => {
  it("does not let shackle-leg rings show through the body (detail true and false)", () => {
    for (const detail of [false, true]) {
      const buffer = exportDocumentPng(lockDoc(detail));
      const png = readPng(buffer);
      // Body fill is (24,72)-(136,156). Inset past the body's own outer ring.
      const dark = countDark(png, 36, 84, 124, 144, 55);
      expect(dark, `detail=${detail}`).toBeLessThan(40);
      const body = pngPixel(buffer, 80, 110);
      expect(body.r).toBeGreaterThan(200);
      expect(body.g).toBeGreaterThan(150);
      expect(body.b).toBeLessThan(120);
    }
  });

  it("keeps outline thickness outside the fill, not eating inward", () => {
    const added = addNodes(createEmptyDocument({ frame: { width: 120, height: 80, fill: "#ffffff" } }), [
      { type: "rect", x: 24, y: 16, width: 72, height: 48, fill: "#4aa3ff" },
    ]);
    const grouped = groupNodes(added.document, [added.nodes[0].id]);
    const doc = updateNodes(grouped.document, [
      { id: grouped.group.id, patch: { outline: { stroke: "#111111", strokeWidth: 10, strokeLineJoin: "round" } } },
    ]);
    const png = exportDocumentPng(doc);
    const inner = pngPixel(png, 26, 40);
    expect(inner.b).toBeGreaterThan(150);
    expect(inner.r).toBeLessThan(80);
    const ring = pngPixel(png, 19, 40);
    expect(ring.r).toBeLessThan(40);
    expect(ring.g).toBeLessThan(40);
    const outside = pngPixel(png, 10, 40);
    expect(outside.r).toBeGreaterThan(200);
    expect(outside.g).toBeGreaterThan(200);
  });

  it("paints the outline path before child fills in SVG", () => {
    const svg = documentFrameToSvg(lockDoc(false));
    const ringAt = svg.indexOf('fill="#111111"');
    const bodyAt = svg.indexOf('fill="#f2c94c"');
    expect(ringAt).toBeGreaterThan(0);
    expect(bodyAt).toBeGreaterThan(ringAt);
  });

  it("still clips oversized fill so it cannot spill past the clip shape", () => {
    const doc = addNodes(createEmptyDocument({ frame: { width: 140, height: 140, fill: "#ffffff" } }), [
      {
        type: "group",
        outline: { stroke: "#111111", strokeWidth: 16, strokeLineJoin: "round" },
        children: [
          {
            type: "group",
            clip: true,
            children: [
              { type: "ellipse", x: 30, y: 30, width: 80, height: 80, fill: "#ffffff" },
              { type: "rect", x: 0, y: 0, width: 140, height: 140, fill: "#ff00ff" },
            ],
          },
        ],
      },
    ]).document;
    const png = exportDocumentPng(doc);
    const spill = pngPixel(png, 18, 70);
    expect(spill.r).toBeLessThan(80);
    expect(spill.b).toBeLessThan(80);
    const inside = pngPixel(png, 70, 70);
    expect(inside.r).toBeGreaterThan(200);
    expect(inside.b).toBeGreaterThan(200);
  });
});

describe("trial5 A: seams stay on visible edges only", () => {
  it("does not draw a seam across a lid that covers the body", () => {
    const added = addNodes(createEmptyDocument({ frame: { width: 120, height: 100, fill: "#ffffff" } }), [
      { type: "rect", x: 20, y: 40, width: 80, height: 40, fill: "#cc3333" },
      { type: "rect", x: 10, y: 20, width: 100, height: 30, fill: "#3366cc" },
    ]);
    const grouped = groupNodes(
      added.document,
      added.nodes.map((node) => node.id),
    );
    const doc = updateNodes(grouped.document, [
      {
        id: grouped.group.id,
        patch: {
          outline: { stroke: "#111111", strokeWidth: 8, strokeLineJoin: "round", detail: true, detailWidth: 6 },
        },
      },
    ]);
    const png = exportDocumentPng(doc);
    const covered = pngPixel(png, 50, 40);
    expect(covered.b).toBeGreaterThan(150);
    expect(covered.r).toBeLessThan(80);
    const exposed = pngPixel(png, 20, 62);
    expect(exposed.r + exposed.g + exposed.b).toBeLessThan(80 * 3);
  });
});

describe("trial5 B: dropShadow on clip group inside outlined group", () => {
  it("keeps a clip-group dropShadow visible under an outlined parent", () => {
    const withFx = coinDoc({ clipShadow: true, starShadow: false });
    const without = coinDoc({ clipShadow: false, starShadow: false });
    const fxBuf = exportDocumentPng(withFx);
    const baseBuf = exportDocumentPng(without);
    const fxPng = readPng(fxBuf);
    const basePng = readPng(baseBuf);
    const svg = documentFrameToSvg(withFx);
    expect(svg).toContain("feOffset");
    expect(svg).toContain('dx="3"');
    expect(svg).toContain('dy="7"');
    const below = countDarkerThan(fxPng, basePng, 60, 118, 130, 148, 4);
    const above = countDarkerThan(fxPng, basePng, 50, 4, 110, 22, 4);
    expect(below).toBeGreaterThan(80);
    expect(above).toBeLessThan(20);
    expect(below).toBeGreaterThan(above * 4);
    const ring = pngPixel(fxBuf, 80, 10);
    expect(ring.r).toBeLessThan(40);
    expect(ring.g).toBeLessThan(40);
  });

  it("casts a star dropShadow onto the clipped coin face", () => {
    const withFx = coinDoc({ clipShadow: false, starShadow: true });
    const without = coinDoc({ clipShadow: false, starShadow: false });
    const fxPng = readPng(exportDocumentPng(withFx));
    const basePng = readPng(exportDocumentPng(without));
    const onFace = countDarkerThan(fxPng, basePng, 70, 70, 100, 95);
    expect(onFace).toBeGreaterThan(20);
    const gold = pngPixel(exportDocumentPng(withFx), 80, 110);
    expect(gold.r).toBeGreaterThan(180);
    expect(gold.g).toBeGreaterThan(140);
    expect(gold.b).toBeLessThan(140);
    const aboveStar = pngPixel(exportDocumentPng(withFx), 80, 24);
    expect(aboveStar.r).toBeGreaterThan(180);
  });
});

const OFFSET_SHADOW: DropShadowEffect = {
  type: "dropShadow",
  x: 8,
  y: 12,
  blur: 2,
  color: "#000000",
  opacity: 1,
};

function offsetShadowNestings(): Record<string, DesignDocument> {
  const ellipse: AddNodeInput = {
    type: "ellipse",
    x: 48,
    y: 40,
    width: 48,
    height: 48,
    fill: null,
    effects: [OFFSET_SHADOW],
  };
  const clipMask: AddNodeInput = { type: "rect", x: 8, y: 8, width: 144, height: 144, fill: "#ffffff" };
  const lightOutline = { stroke: "#c8c8c8", strokeWidth: 12, strokeLineJoin: "round" as const };
  return {
    alone: addNodes(createEmptyDocument({ frame: { width: 160, height: 160, fill: "#ffffff" } }), [ellipse])
      .document,
    insideClip: addNodes(createEmptyDocument({ frame: { width: 160, height: 160, fill: "#ffffff" } }), [
      { type: "group", clip: true, children: [clipMask, ellipse] },
    ]).document,
    insideOutlined: addNodes(createEmptyDocument({ frame: { width: 160, height: 160, fill: "#ffffff" } }), [
      { type: "group", outline: lightOutline, children: [ellipse] },
    ]).document,
    clipInsideOutlined: addNodes(createEmptyDocument({ frame: { width: 160, height: 160, fill: "#ffffff" } }), [
      {
        type: "group",
        outline: lightOutline,
        children: [
          {
            type: "group",
            clip: true,
            effects: [OFFSET_SHADOW],
            children: [clipMask, { type: "ellipse", x: 48, y: 40, width: 48, height: 48, fill: null }],
          },
        ],
      },
    ]).document,
  };
}

describe("trial5 B: dropShadow offset is preserved in every nesting", () => {
  const nestings = offsetShadowNestings();
  const shapeCx = 48 + 24;
  const shapeCy = 40 + 24;

  for (const name of Object.keys(nestings)) {
    it(`${name}: centroid shifts by about (x,y) with no opposite-side halo`, () => {
      const doc = nestings[name];
      const svg = documentFrameToSvg(doc);
      expect(svg).toContain('dx="8"');
      expect(svg).toContain('dy="12"');
      const png = readPng(exportDocumentPng(doc));
      const fromSvg = readPng(rasterizeSvg(svg));
      for (const image of [png, fromSvg]) {
        const shadow = darkCentroid(image);
        expect(shadow.n, name).toBeGreaterThan(400);
        expect(Math.abs(shadow.x - (shapeCx + OFFSET_SHADOW.x)), `${name} x`).toBeLessThan(2);
        expect(Math.abs(shadow.y - (shapeCy + OFFSET_SHADOW.y)), `${name} y`).toBeLessThan(2);
        expect(countDark(image, 0, 0, 47, 39), `${name} opposite`).toBe(0);
        expect(countDark(image, 96, 88, 120, 120), `${name} along`).toBeGreaterThan(0);
      }
    });
  }

  it("still paints outerGlow around an outlined group's own ring", () => {
    const added = addNodes(createEmptyDocument({ frame: { width: 80, height: 80, fill: "#ffffff" } }), [
      { type: "ellipse", x: 24, y: 24, width: 32, height: 32, fill: "#3366ff" },
    ]);
    const grouped = groupNodes(added.document, [added.nodes[0].id]);
    const doc = updateNodes(grouped.document, [
      {
        id: grouped.group.id,
        patch: {
          outline: { stroke: "#111111", strokeWidth: 8, strokeLineJoin: "round" },
          effects: [{ type: "outerGlow", blur: 6, color: "#00ffff", opacity: 1 }],
        },
      },
    ]);
    const png = exportDocumentPng(doc);
    const glow = pngPixel(png, 12, 40);
    expect(glow.b).toBeGreaterThan(80);
    expect(glow.g).toBeGreaterThan(80);
    const ring = pngPixel(png, 20, 40);
    expect(ring.r).toBeLessThan(40);
  });
});

describe("trial5 D: rotation around content centre", () => {
  it("keeps a group that fitted unrotated inside the frame after 45deg", () => {
    const added = addNodes(createEmptyDocument({ frame: { width: 512, height: 512, fill: "#ffffff" } }), [
      { type: "rect", x: 156, y: 116, width: 200, height: 280, fill: "#111111" },
    ]);
    const made = groupNodes(added.document, [added.nodes[0].id]);
    const unrot = firstFrame(made.document).children[0];
    const unrotBox = drawnBoxInParent(unrot)!;
    expect(unrotBox.minX).toBeGreaterThan(4);
    expect(unrotBox.minY).toBeGreaterThan(4);
    expect(unrotBox.maxX).toBeLessThan(508);
    expect(unrotBox.maxY).toBeLessThan(508);

    const rotated = updateNodes(made.document, [{ id: made.group.id, patch: { rotation: 45 } }]);
    const rotNode = firstFrame(rotated).children[0];
    const rotBox = drawnBoxInParent(rotNode)!;
    expect(rotBox.minX).toBeGreaterThan(-1);
    expect(rotBox.minY).toBeGreaterThan(-1);
    expect(rotBox.maxX).toBeLessThan(513);
    expect(rotBox.maxY).toBeLessThan(513);
    const cx = (unrotBox.minX + unrotBox.maxX) / 2;
    const cy = (unrotBox.minY + unrotBox.maxY) / 2;
    expect((rotBox.minX + rotBox.maxX) / 2).toBeCloseTo(cx, 0);
    expect((rotBox.minY + rotBox.maxY) / 2).toBeCloseTo(cy, 0);
  });

  it("grows the AABB of a 352x534 sword so a 512 frame must crop after 45deg", () => {
    const node = createNodeFromInput({
      type: "group",
      rotation: 45,
      children: [{ type: "rect", x: 80, y: 0, width: 352, height: 534, fill: "#111111" }],
    });
    expect(node.type).toBe("group");
    const pivot = nodePivot(node);
    const box = drawnBoxInParent(node)!;
    expect(pivot.x).toBeCloseTo(80 + 176, 0);
    expect(pivot.y).toBeCloseTo(267, 0);
    expect(box.minY).toBeLessThan(0);
    expect(box.maxY - box.minY).toBeGreaterThan(512);
    const unrot = createNodeFromInput({
      type: "group",
      children: [{ type: "rect", x: 80, y: 0, width: 352, height: 534, fill: "#111111" }],
    });
    const unrotBox = drawnBoxInParent(unrot)!;
    expect(unrotBox.maxY).toBeGreaterThan(512);
  });
});
