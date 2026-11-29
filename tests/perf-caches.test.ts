import { describe, expect, it } from "vitest";
import { exteriorRingPathData, unionCoverPathData, unionSilhouettePathData } from "../src/core/boolean.js";
import { createEmptyDocument, createNodeFromInput } from "../src/core/document.js";
import { DocumentHistory, HISTORY_LIMIT } from "../src/core/history.js";
import type { DesignNode } from "../src/core/types.js";

function squares(): DesignNode[] {
  return [
    createNodeFromInput({ type: "rect", x: 0, y: 0, width: 40, height: 40, fill: "#111111" }),
    createNodeFromInput({ type: "rect", x: 60, y: 0, width: 40, height: 40, fill: "#222222" }),
  ];
}

describe("outline geometry caches", () => {
  it("recomputes rings when any shape field changes, including ones outside the old silhouette key", () => {
    const nodes = squares();
    const base = exteriorRingPathData(nodes, 6);
    expect(exteriorRingPathData(structuredClone(nodes), 6)).toEqual(base);

    const rotated = structuredClone(nodes);
    rotated[1] = { ...rotated[1], rotation: 30, pivotX: 0, pivotY: 0 };
    const pivoted = structuredClone(rotated);
    pivoted[1] = { ...pivoted[1], pivotX: 1, pivotY: 1 };
    expect(exteriorRingPathData(rotated, 6)).not.toEqual(base);
    expect(exteriorRingPathData(pivoted, 6)).not.toEqual(exteriorRingPathData(rotated, 6));
    expect(exteriorRingPathData(nodes, 10)).not.toEqual(base);
  });

  it("recomputes the silhouette when only the rotation pivot changes", () => {
    const [square] = squares();
    const rotated = { ...square, rotation: 30, pivotX: 0, pivotY: 0 };
    const before = unionSilhouettePathData([rotated]);
    const after = unionSilhouettePathData([{ ...rotated, pivotX: 1, pivotY: 1 }]);
    expect(after?.x).not.toBeCloseTo(before!.x, 3);
  });

  it("recomputes the cover union when a node moves", () => {
    const nodes = squares();
    const before = unionCoverPathData(nodes);
    const moved = structuredClone(nodes);
    moved[0] = { ...moved[0], x: 200 };
    expect(unionCoverPathData(moved)).not.toEqual(before);
    expect(unionCoverPathData(nodes)).toEqual(before);
  });
});

describe("DocumentHistory", () => {
  it("keeps at most HISTORY_LIMIT undo steps, dropping the oldest", () => {
    const history = new DocumentHistory(createEmptyDocument({ name: "r0" }));
    for (let i = 1; i <= HISTORY_LIMIT + 20; i++) history.commit(createEmptyDocument({ name: `r${i}` }));
    let steps = 0;
    while (history.canUndo) {
      history.undo();
      steps++;
    }
    expect(steps).toBe(HISTORY_LIMIT);
    expect(history.document.name).toBe("r20");
    history.redo();
    expect(history.document.name).toBe("r21");
  });
});
