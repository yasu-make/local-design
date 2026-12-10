import { describe, expect, it } from "vitest";
import { addNodes, createEmptyDocument, findNode, resizeFromHandle } from "../src/core/document.js";
import { apply, nodeLocalMatrix } from "../src/core/transform.js";
import type { DesignNode } from "../src/core/types.js";

function seed(rotation: number) {
  const { document, nodes } = addNodes(createEmptyDocument("Resize"), [
    { type: "rect", x: 100, y: 80, width: 120, height: 80, rotation },
  ]);
  return { document, id: nodes[0].id };
}

const point = (node: DesignNode, fx: number, fy: number) => apply(nodeLocalMatrix(node), fx * node.width, fy * node.height);

const HANDLES: Array<[string, number, number, [number, number]]> = [
  ["se", 30, 20, [0, 0]],
  ["nw", -30, -20, [1, 1]],
  ["ne", 30, -20, [0, 1]],
  ["sw", -30, 20, [1, 0]],
  ["e", 30, 0, [0, 0.5]],
  ["n", 0, -20, [0.5, 1]],
];

describe("resizeFromHandle", () => {
  for (const rotation of [0, 71, 200]) {
    for (const [handle, dx, dy, [fx, fy]] of HANDLES) {
      it(`${handle} at ${rotation}° keeps the opposite point in place`, () => {
        const { document, id } = seed(rotation);
        const before = findNode(document, id)!;
        const after = findNode(resizeFromHandle(document, id, handle, dx, dy), id)!;
        expect(after.width).toBe(120 + Math.abs(dx));
        expect(after.height).toBe(80 + Math.abs(dy));
        const fixedBefore = point(before, fx, fy);
        const fixedAfter = point(after, fx, fy);
        expect(fixedAfter.x).toBeCloseTo(fixedBefore.x, 6);
        expect(fixedAfter.y).toBeCloseTo(fixedBefore.y, 6);
      });
    }
  }

  it("keeps the box at least 1 by 1, anchored at the opposite corner", () => {
    const { document, id } = seed(0);
    const after = findNode(resizeFromHandle(document, id, "se", -500, -500), id)!;
    expect([after.x, after.y, after.width, after.height]).toEqual([100, 80, 1, 1]);
  });
});
