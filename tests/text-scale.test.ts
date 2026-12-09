import { describe, expect, it } from "vitest";
import { addNodes, createEmptyDocument, findNode, scaleTextFromCorner, type TextCorner } from "../src/core/document.js";
import { measureFrameTexts } from "../src/core/text-measure.js";
import { apply, nodeLocalMatrix } from "../src/core/transform.js";
import type { TextNode } from "../src/core/types.js";

function seed(extra: Partial<TextNode> = {}) {
  const { document, nodes } = addNodes(createEmptyDocument("Scale"), [
    { type: "text", content: "Hello\nWorld", x: 100, y: 80, fontSize: 20, letterSpacing: 2, strokeWidth: 1, stroke: "#000000", ...extra },
  ]);
  return { document, id: nodes[0].id };
}

const text = (doc: ReturnType<typeof seed>["document"], id: string) => findNode(doc, id) as TextNode;

/** Corner of the selection box ([0, 0, width, height] in local space) in parent space. */
function cornerInParent(node: TextNode, fx: number, fy: number) {
  return apply(nodeLocalMatrix(node), fx * node.width, fy * node.height);
}

const OPPOSITE: Record<TextCorner, [number, number]> = { se: [0, 0], nw: [1, 1], ne: [0, 1], sw: [1, 0] };

describe("scaleTextFromCorner", () => {
  it("scales fontSize, letterSpacing and strokeWidth by one factor", () => {
    const { document, id } = seed();
    const before = text(document, id);
    const after = text(scaleTextFromCorner(document, id, "se", before.width, before.height), id);
    expect(after.fontSize).toBe(40);
    expect(after.letterSpacing).toBe(4);
    expect(after.strokeWidth).toBe(2);
    expect(after.width).toBeCloseTo(before.width * 2, 1);
    expect(after.height).toBeCloseTo(before.height * 2, 1);
  });

  for (const rotation of [0, 30, 90, 200]) {
    for (const corner of ["se", "nw", "ne", "sw"] as const) {
      it(`keeps the opposite corner fixed (${corner}, ${rotation}°)`, () => {
        const { document, id } = seed({ rotation, scaleX: -1 });
        const before = text(document, id);
        const [ax, ay] = OPPOSITE[corner];
        const grow = { x: (ax === 0 ? 1 : -1) * 30, y: (ay === 0 ? 1 : -1) * 10 };
        const after = text(scaleTextFromCorner(document, id, corner, grow.x, grow.y), id);
        expect(after.fontSize).toBeGreaterThan(before.fontSize);
        const fixedBefore = cornerInParent(before, ax, ay);
        const fixedAfter = cornerInParent(after, ax, ay);
        expect(fixedAfter.x).toBeCloseTo(fixedBefore.x, 6);
        expect(fixedAfter.y).toBeCloseTo(fixedBefore.y, 6);
      });
    }
  }

  it("shrinks when dragged inward and clamps fontSize to the range", () => {
    const { document, id } = seed();
    const before = text(document, id);
    expect(text(scaleTextFromCorner(document, id, "se", -before.width / 2, -before.height / 2), id).fontSize).toBe(10);
    expect(text(scaleTextFromCorner(document, id, "se", -before.width * 3, -before.height * 3), id).fontSize).toBe(1);
    expect(text(scaleTextFromCorner(document, id, "se", before.width * 200, before.height * 200), id).fontSize).toBe(1000);
  });

  it("scales measured metrics instead of falling back to the estimate", () => {
    const { document, id } = seed();
    const frame = document.pages[0].frames[0];
    measureFrameTexts(frame);
    const before = text(document, id);
    expect(before.metrics).toBeDefined();
    const after = text(scaleTextFromCorner(document, id, "se", before.width, before.height), id);
    expect(after.metrics?.box).toEqual(before.metrics?.box.map((value) => value * 2));
    expect(after.width).toBeCloseTo(before.width * 2, 1);
  });

  it("leaves a text box with no size unchanged", () => {
    const { document, id } = seed();
    const empty = structuredClone(document);
    Object.assign(findNode(empty, id)!, { width: 0, height: 0 });
    expect(scaleTextFromCorner(empty, id, "se", 10, 10)).toBe(empty);
  });
});
