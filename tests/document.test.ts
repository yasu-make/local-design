import { mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  addNodes,
  createEmptyDocument,
  deleteNodes,
  findNode,
  firstFrame,
  groupNodes,
  ungroupNode,
  updateNodes,
} from "../src/core/document.js";
import { DocumentHistory } from "../src/core/history.js";
import { loadDocumentFile, saveDocumentFile } from "../src/core/io.js";
import { DocumentValidationError, parseDocument } from "../src/core/schema.js";

describe("document model", () => {
  it("adds, updates, and deletes nodes", () => {
    let doc = createEmptyDocument("テスト");
    const added = addNodes(doc, [
      { type: "rect", name: "箱", x: 10, y: 20, width: 30, height: 40, fill: "#ff0000" },
    ]);
    doc = added.document;
    expect(added.nodes[0].type).toBe("rect");
    expect(firstFrame(doc).children).toHaveLength(1);

    doc = updateNodes(doc, [{ id: added.nodes[0].id, patch: { x: 50, fill: "#00ff00" } }]);
    const updated = findNode(doc, added.nodes[0].id);
    expect(updated?.x).toBe(50);
    if (updated?.type !== "rect") throw new Error("expected rect");
    expect(updated.fill).toBe("#00ff00");

    doc = deleteNodes(doc, [added.nodes[0].id]);
    expect(firstFrame(doc).children).toHaveLength(0);
  });

  it("groups and ungroups nodes, preserving local coordinates", () => {
    let doc = createEmptyDocument();
    const { document: withNodes, nodes } = addNodes(doc, [
      { type: "rect", x: 10, y: 20, width: 20, height: 20, fill: "#111111" },
      { type: "ellipse", x: 40, y: 50, width: 10, height: 10, fill: "#222222" },
    ]);
    doc = withNodes;
    const grouped = groupNodes(doc, nodes.map((node) => node.id));
    doc = grouped.document;
    expect(grouped.group.type).toBe("group");
    expect(grouped.group.x).toBe(10);
    expect(grouped.group.y).toBe(20);
    expect(grouped.group.children[0].x).toBe(0);
    expect(grouped.group.children[1].x).toBe(30);
    expect(firstFrame(doc).children).toHaveLength(1);

    doc = ungroupNode(doc, grouped.group.id);
    expect(firstFrame(doc).children).toHaveLength(2);
    expect(firstFrame(doc).children[0].x).toBe(10);
    expect(firstFrame(doc).children[1].x).toBe(40);
  });

  it("undoes and redoes snapshots", () => {
    const initial = createEmptyDocument();
    const history = new DocumentHistory(initial);
    const added = addNodes(initial, [{ type: "rect", x: 1, y: 1, width: 10, height: 10 }]);
    history.commit(added.document);
    expect(firstFrame(history.document).children).toHaveLength(1);
    history.undo();
    expect(firstFrame(history.document).children).toHaveLength(0);
    history.redo();
    expect(firstFrame(history.document).children).toHaveLength(1);
  });

  it("rejects invalid files with a clear error", () => {
    expect(() => parseDocument({ hello: "world" })).toThrow(DocumentValidationError);
    try {
      parseDocument({ version: 99, name: "", revision: -1, pages: [] });
    } catch (error) {
      expect(error).toBeInstanceOf(DocumentValidationError);
      const message = (error as DocumentValidationError).message;
      expect(message).toMatch(/Invalid design document/);
      expect(message).toMatch(/version|pages|name|revision/);
    }
    expect(() =>
      parseDocument({
        version: 1,
        name: "x",
        revision: 0,
        pages: [
          {
            id: "p",
            name: "p",
            frames: [
              {
                id: "f",
                name: "f",
                x: 0,
                y: 0,
                width: 100,
                height: 100,
                fill: "red",
                children: [],
              },
            ],
          },
        ],
      }),
    ).toThrow(/color/);
  });

  it("round-trips save and load", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "ld-io-"));
    const file = path.join(dir, "sample.design.json");
    let doc = createEmptyDocument("往復");
    doc = addNodes(doc, [
      { type: "text", x: 8, y: 8, content: "こんにちは", fill: "#222222" },
      { type: "path", x: 0, y: 0, width: 40, height: 40, d: "M 0 0 L 40 40", stroke: "#000000" },
    ]).document;
    await saveDocumentFile(file, doc);
    const loaded = await loadDocumentFile(file);
    expect(loaded).toEqual(doc);
  });

  it("rejects malformed JSON files on load", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "ld-bad-"));
    const file = path.join(dir, "bad.design.json");
    await writeFile(file, "{not json", "utf8");
    await expect(loadDocumentFile(file)).rejects.toThrow(/Invalid JSON/);
  });
});
