import { copyFile, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { exteriorRingPathData, unionCoverPathData, unionSilhouettePathData } from "../src/core/boolean.js";
import { addNodes, createEmptyDocument, createNodeFromInput, firstFrame, updateNodes, cloneDocument } from "../src/core/document.js";
import { DocumentHistory, HISTORY_LIMIT } from "../src/core/history.js";
import { currentTextMetrics, textMetricsKey } from "../src/core/text-layout.js";
import type { DesignNode, TextNode } from "../src/core/types.js";
import { ROOT } from "./helpers.js";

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
  it("isolates mutable containers across edits, snapshots and returned documents", () => {
    const src = "data:image/png;base64," + "a".repeat(1_500_000);
    const { document, nodes } = addNodes(createEmptyDocument("Image"), [
      { type: "image", src, width: 100, height: 80 }, { type: "rect", width: 20, height: 20 },
    ]);
    const history = new DocumentHistory(document);
    const next = updateNodes(document, [{ id: nodes[1].id, patch: { width: 48 } }]);
    expect(firstFrame(next).children[0]).not.toBe(firstFrame(document).children[0]);
    expect(firstFrame(document).children[1].width).toBe(20);
    expect(() => updateNodes(next, [{ id: nodes[1].id, patch: { opacity: 2 } }])).toThrow();
    history.commit(next);
    firstFrame(next).children[0].x = 7;
    expect(firstFrame(document).children[0].x).toBe(0);
    firstFrame(history.document).children.length = 0;
    const copy = cloneDocument(next);
    firstFrame(copy).children[0].x = 42;
    firstFrame(next).children[1].width = 12;
    const previous = history.undo();
    expect(firstFrame(previous).children[1].width).toBe(20);
    const redo = history.redo();
    firstFrame(previous).children.length = 0;
    expect(firstFrame(redo).children[1].width).toBe(48);
    firstFrame(redo).children[0].x = 99;
    expect(firstFrame(history.undo()).children[1].width).toBe(20);
    history.redo();
    expect(firstFrame(history.document).children[0]).toMatchObject({ x: 0, src });
  });

  it("isolates frame arrays and applies parent and child edits in either order", () => {
    const { document } = addNodes(createEmptyDocument("Nested"), [
      { type: "group", children: [{ type: "rect", width: 42 }] },
    ]);
    const group = firstFrame(document).children[0];
    if (group.type !== "group") throw new Error("Expected group");
    document.pages[0].frames.push(firstFrame(createEmptyDocument("Other")));
    const edits = [{ id: group.id, patch: { x: 13 } }, { id: group.children[0].id, patch: { width: 60 } }];
    for (const order of [edits, [...edits].reverse()]) {
      const next = updateNodes(document, order);
      expect(firstFrame(next).children[0]).toMatchObject({ x: 13, children: [{ width: 60 }] });
      next.pages[0].frames[1].children.push(group);
      expect(document.pages[0].frames[1].children).toHaveLength(0);
      expect(group.children[0].width).toBe(42);
    }
  });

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

describe("saved text metrics", () => {
  function textDoc() {
    return addNodes(createEmptyDocument({ frame: { width: 200, height: 100 } }), [
      { type: "text", content: "Hello", fontSize: 24 },
      { type: "text", content: "World", fontSize: 32, fontWeight: 800 },
    ]).document;
  }

  async function freshMeasurer() {
    vi.resetModules();
    return import("../src/core/text-measure.js");
  }

  it("are reused by a new process when the key (layout + fonts) matches", async () => {
    const doc = textDoc();
    expect((await freshMeasurer()).refreshDocumentTextMetrics(doc)).toHaveLength(2);
    const saved = JSON.parse(JSON.stringify(doc)) as typeof doc;
    const [hello] = firstFrame(saved).children as TextNode[];
    expect(currentTextMetrics(hello)).toEqual(hello.metrics);

    const { refreshDocumentTextMetrics } = await freshMeasurer();
    expect(refreshDocumentTextMetrics(saved)).toEqual([]);
    expect(saved).toEqual(doc);
  });

  it("are measured again when the fonts or the layout change, or the key has no font hash", async () => {
    const doc = textDoc();
    (await freshMeasurer()).refreshDocumentTextMetrics(doc);
    const dir = await mkdtemp(path.join(os.tmpdir(), "local-design-fonts-"));
    const extra = path.join(dir, "Extra.ttf");
    await copyFile(path.join(ROOT, "fonts/Inter-Regular.ttf"), extra);
    const { refreshDocumentTextMetrics } = await freshMeasurer();
    try {
      expect(refreshDocumentTextMetrics(structuredClone(doc), [extra])).toHaveLength(2);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }

    const edited = structuredClone(doc);
    (firstFrame(edited).children[0] as TextNode).content = "Hello!";
    expect(refreshDocumentTextMetrics(edited).map((node) => node.content)).toEqual(["Hello!"]);

    const old = structuredClone(doc);
    for (const node of firstFrame(old).children as TextNode[]) node.metrics = { ...node.metrics!, key: textMetricsKey(node) };
    expect(refreshDocumentTextMetrics(old)).toHaveLength(2);
    expect(old).toEqual(doc);
  });
});
