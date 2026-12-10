import { describe, expect, it } from "vitest";
import {
  addNodes,
  createEmptyDocument,
  findNode,
  findNodeLocation,
  firstFrame,
  moveByFrameDelta,
  nodeOnFrame,
  groupNodes,
  pasteNodes,
  resizeFromHandle,
  scaleTextFromCorner,
  updateNodes,
} from "../src/core/document.js";
import { apply, nodeLocalMatrix, nodeFrameMatrix } from "../src/core/transform.js";
import type { DesignNode, GroupNode } from "../src/core/types.js";
import {
  doubleClickTarget,
  layerDropIndex,
  marqueeHits,
  pickTarget,
  selectionBounds,
  sharedParentGroup,
} from "../src/editor/selection.js";

const center = (node: DesignNode) => apply(nodeLocalMatrix(node), node.width / 2, node.height / 2);

function rect(rotation = 0) {
  const { document, nodes } = addNodes(createEmptyDocument("Resize"), [
    { type: "rect", x: 100, y: 80, width: 120, height: 60, rotation },
  ]);
  return { document, id: nodes[0]!.id };
}

describe("resizeFromHandle options", () => {
  for (const rotation of [0, 35]) {
    it(`keepRatio scales a corner by the larger change (${rotation}°) and keeps the opposite corner`, () => {
      const { document, id } = rect(rotation);
      const before = findNode(document, id)!;
      const after = findNode(resizeFromHandle(document, id, "se", 60, 6, { keepRatio: true }), id)!;
      expect([after.width, after.height]).toEqual([180, 90]);
      const fixed = (node: DesignNode) => apply(nodeLocalMatrix(node), 0, 0);
      expect(fixed(after).x).toBeCloseTo(fixed(before).x, 6);
      expect(fixed(after).y).toBeCloseTo(fixed(before).y, 6);
    });

    it(`fromCenter grows both sides and keeps the middle (${rotation}°)`, () => {
      const { document, id } = rect(rotation);
      const before = findNode(document, id)!;
      for (const [handle, dx, dy, w, h] of [
        ["se", 10, 5, 140, 70],
        ["w", 10, 0, 100, 60],
        ["n", 0, -15, 120, 90],
      ] as const) {
        const after = findNode(resizeFromHandle(document, id, handle, dx, dy, { fromCenter: true }), id)!;
        expect([handle, after.width, after.height]).toEqual([handle, w, h]);
        expect(center(after).x).toBeCloseTo(center(before).x, 6);
        expect(center(after).y).toBeCloseTo(center(before).y, 6);
      }
    });
  }

  it("keepRatio leaves side handles alone and stays at least 1 by 1", () => {
    const { document, id } = rect();
    expect(findNode(resizeFromHandle(document, id, "e", 30, 0, { keepRatio: true }), id)!.height).toBe(60);
    const tiny = findNode(resizeFromHandle(document, id, "se", -500, -500, { keepRatio: true }), id)!;
    expect(tiny.height).toBe(1);
    expect(tiny.width).toBe(2);
  });

  it("text scales from its center with fromCenter", () => {
    const { document, nodes } = addNodes(createEmptyDocument("Text"), [
      { type: "text", content: "Hi", x: 50, y: 50, fontSize: 20, rotation: 20 },
    ]);
    const id = nodes[0]!.id;
    const before = findNode(document, id)!;
    const after = findNode(scaleTextFromCorner(document, id, "se", 10, 5, true), id)!;
    expect(after.type === "text" && after.fontSize).toBeGreaterThan(20);
    expect(center(after).x).toBeCloseTo(center(before).x, 4);
    expect(center(after).y).toBeCloseTo(center(before).y, 4);
  });
});

function grouped() {
  const seeded = addNodes(createEmptyDocument("Groups"), [
    { type: "rect", name: "A", x: 40, y: 40, width: 60, height: 40 },
    { type: "rect", name: "B", x: 140, y: 40, width: 60, height: 40 },
    { type: "rect", name: "C", x: 300, y: 200, width: 60, height: 40 },
  ]);
  const [a, b, c] = seeded.nodes.map((node) => node.id) as [string, string, string];
  const inner = groupNodes(seeded.document, [a, b]);
  const outer = groupNodes(inner.document, [inner.group.id]);
  return { document: outer.document, outer: outer.group.id, inner: inner.group.id, a, b, c };
}

describe("picking on the canvas", () => {
  it("a click picks the outermost group, then the node at the selected level", () => {
    const { document, outer, inner, a, b, c } = grouped();
    // Scopes: the parents of the selected nodes.
    expect(pickTarget(document, a, new Set(), false)).toBe(outer);
    expect(pickTarget(document, a, new Set([outer]), false)).toBe(inner);
    expect(pickTarget(document, b, new Set([inner]), false)).toBe(b);
    expect(pickTarget(document, c, new Set([inner]), false)).toBe(c);
    expect(pickTarget(document, a, new Set(), true)).toBe(a);
  });

  it("a double-click goes one level in, and edits once the hit node is selected", () => {
    const { document, outer, inner, a } = grouped();
    expect(doubleClickTarget(document, a, [outer])).toMatchObject({ kind: "enter", node: { id: inner } });
    expect(doubleClickTarget(document, a, [inner])).toMatchObject({ kind: "enter", node: { id: a } });
    expect(doubleClickTarget(document, a, [a])).toMatchObject({ kind: "edit", node: { id: a } });
    expect(doubleClickTarget(document, a, [])).toBeNull();
  });

  it("Escape goes to the group all selected nodes share", () => {
    const { document, outer, inner, a, b, c } = grouped();
    expect(sharedParentGroup(document, [a, b])).toBe(inner);
    expect(sharedParentGroup(document, [inner])).toBe(outer);
    expect(sharedParentGroup(document, [a, c])).toBeNull();
    expect(sharedParentGroup(document, [outer])).toBeNull();
    expect(sharedParentGroup(document, [])).toBeNull();
  });
});

describe("marquee and bounds", () => {
  it("picks visible, unlocked top-level nodes it touches, rotated boxes included", () => {
    const { document, outer, c } = grouped();
    let doc = updateNodes(document, [{ id: c, patch: { rotation: 45 } }]);
    const extra = addNodes(doc, [
      { type: "rect", name: "Locked", x: 150, y: 120, width: 20, height: 20, locked: true },
      { type: "rect", name: "Hidden", x: 150, y: 120, width: 20, height: 20, visible: false },
    ]);
    doc = extra.document;
    const frame = firstFrame(doc);
    expect(marqueeHits(frame, { minX: 0, minY: 0, maxX: 120, maxY: 200 })).toEqual([outer]);
    // C (300..360 × 200..240) turned 45° reaches left past x 300.
    expect(marqueeHits(frame, { minX: 290, minY: 215, maxX: 296, maxY: 225 })).toEqual([c]);
    expect(marqueeHits(frame, { minX: 140, minY: 110, maxX: 180, maxY: 150 })).toEqual([]);
  });

  it("selection bounds cover every node in frame space", () => {
    const { document, a, c } = grouped();
    const items = [a, c].map((id) => findNodeLocation(document, id)!);
    expect(selectionBounds(items)).toEqual({ minX: 40, minY: 40, maxX: 360, maxY: 240 });
  });
});

describe("pasteNodes", () => {
  it("adds copies with new ids on top of the frame, moved by the offset", () => {
    const { document, outer } = grouped();
    const frame = firstFrame(document);
    const source = findNode(document, outer)! as GroupNode;
    const { document: next, nodes } = pasteNodes(document, [source], frame.id, 20);
    const pasted = nodes[0] as GroupNode;
    expect(firstFrame(next).children.at(-1)!.id).toBe(pasted.id);
    expect([pasted.x, pasted.y]).toEqual([source.x + 20, source.y + 20]);
    const ids = (node: DesignNode): string[] => [node.id, ...(node.type === "group" ? node.children.flatMap(ids) : [])];
    expect(ids(pasted).some((id) => ids(source).includes(id))).toBe(false);
    expect(ids(pasted)).toHaveLength(ids(source).length);
  });

  it("nodeOnFrame keeps a node from a moved, turned, scaled group where it was on the frame", () => {
    const { document, inner, a } = grouped();
    const turned = updateNodes(document, [{ id: inner, patch: { x: 60, rotation: 30, scaleX: 2 } }]);
    const { node, ancestors } = findNodeLocation(turned, a)!;
    const placed = nodeOnFrame(node, ancestors);
    for (const [fx, fy] of [[0, 0], [node.width, node.height]] as const) {
      const was = apply(nodeFrameMatrix(node, ancestors), fx, fy);
      const now = apply(nodeFrameMatrix(placed, []), fx, fy);
      expect(now.x).toBeCloseTo(was.x, 6);
      expect(now.y).toBeCloseTo(was.y, 6);
    }
  });
});

describe("moveByFrameDelta", () => {
  it("moves top-level and grouped nodes by the same frame-space delta", () => {
    const { document, a, c } = grouped();
    const moved = moveByFrameDelta(document, [a, c], 10, -5);
    expect([findNode(moved, a)!.x, findNode(moved, a)!.y]).toEqual([10, -5]);
    expect([findNode(moved, c)!.x, findNode(moved, c)!.y]).toEqual([310, 195]);
  });
});

describe("layerDropIndex", () => {
  // Back to front, as in frame.children; the panel lists d, c, b, a from the top.
  const siblings = [{ id: "a" }, { id: "b" }, { id: "c" }, { id: "d" }];

  it("puts the node in front of a row it is dropped above, behind one it is dropped below", () => {
    expect(layerDropIndex(siblings, "a", "d", "above")).toBe(3);
    expect(layerDropIndex(siblings, "a", "c", "below")).toBe(1);
    expect(layerDropIndex(siblings, "d", "a", "below")).toBe(0);
    expect(layerDropIndex(siblings, "d", "b", "above")).toBe(2);
  });

  it("is null when the order would not change or the row is not a sibling", () => {
    expect(layerDropIndex(siblings, "b", "a", "above")).toBeNull();
    expect(layerDropIndex(siblings, "b", "c", "below")).toBeNull();
    expect(layerDropIndex(siblings, "b", "zz", "above")).toBeNull();
    expect(layerDropIndex(siblings, "zz", "a", "above")).toBeNull();
  });
});
