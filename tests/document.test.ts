import { mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  addNodes,
  createEmptyDocument,
  createNodeFromInput,
  deleteNodes,
  findNode,
  findNodeLocation,
  firstFrame,
  groupNodes,
  lineFromPoints,
  ungroupNode,
  updateNodes,
} from "../src/core/document.js";
import { documentFrameToSvg } from "../src/core/svg.js";
import { pathVerticesToD } from "../src/editor/geometry.js";
import { TINY_RED_PNG } from "./helpers.js";
import { DocumentHistory } from "../src/core/history.js";
import { loadDocumentFile, saveDocumentFile } from "../src/core/io.js";
import { DocumentValidationError, parseDocument } from "../src/core/schema.js";

describe("document model", () => {
  it("adds, updates, and deletes nodes", () => {
    let doc = createEmptyDocument("Test");
    const added = addNodes(doc, [
      { type: "rect", name: "Box", x: 10, y: 20, width: 30, height: 40, fill: "#ff0000" },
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
    expect(grouped.group.name).toBe("Group");
    expect(nodes[0].name).toBe("Rectangle");
    expect(nodes[1].name).toBe("Ellipse");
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
    expect(() => parseDocument({ version: 99, name: "", revision: -1, pages: [] })).toThrow(
      DocumentValidationError,
    );
    const validExceptVersion = { ...createEmptyDocument("Version"), version: 99 };
    expect(() => parseDocument(validExceptVersion)).toThrow(DocumentValidationError);
    expect(() => parseDocument(validExceptVersion)).toThrow(/version/);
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
    let doc = createEmptyDocument("Roundtrip");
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

  it("normalizes line geometry so width and height stay non-negative", () => {
    const fromPoints = lineFromPoints({ x: 100, y: 80 }, { x: 40, y: 50 });
    expect(fromPoints.x).toBe(40);
    expect(fromPoints.y).toBe(50);
    expect(fromPoints.width).toBe(60);
    expect(fromPoints.height).toBe(30);
    expect(fromPoints.x1).toBe(60);
    expect(fromPoints.y1).toBe(30);
    expect(fromPoints.x2).toBe(0);
    expect(fromPoints.y2).toBe(0);

    const node = createNodeFromInput({ type: "line", ...fromPoints, stroke: "#111111" });
    expect(node.width).toBeGreaterThan(0);
    expect(node.height).toBeGreaterThan(0);
    expect(() => parseDocument(addNodes(createEmptyDocument(), [{ type: "line", ...fromPoints }]).document)).not.toThrow();

    const viaNegativeBox = createNodeFromInput({ type: "line", x: 80, y: 60, width: -40, height: -20 });
    expect(viaNegativeBox.x).toBe(40);
    expect(viaNegativeBox.y).toBe(40);
    expect(viaNegativeBox.width).toBe(40);
    expect(viaNegativeBox.height).toBe(20);
  });

  it("rejects an image node without src at create time", () => {
    expect(() => createNodeFromInput({ type: "image" })).toThrow(/src/);
    expect(() => createNodeFromInput({ type: "image", src: "   " })).toThrow(/src/);
    expect(createNodeFromInput({ type: "image", src: TINY_RED_PNG }).type).toBe("image");
  });

  it("exports a grouped child with ancestor transforms and keeps local moves", () => {
    const { document: withNodes, nodes } = addNodes(createEmptyDocument(), [
      { type: "rect", x: 30, y: 40, width: 20, height: 16, fill: "#111111" },
      { type: "rect", x: 70, y: 40, width: 20, height: 16, fill: "#222222" },
    ]);
    const grouped = groupNodes(withNodes, nodes.map((node) => node.id));
    const child = grouped.group.children[0];
    const svg = documentFrameToSvg(grouped.document, { selectionOnly: [child.id] });
    expect(svg).toContain(`translate(${grouped.group.x} ${grouped.group.y})`);
    expect(svg).toContain(`translate(${child.x} ${child.y})`);
    expect(svg).not.toContain(`translate(${nodes[1].x} ${nodes[1].y})`);

    const moved = updateNodes(grouped.document, [{ id: child.id, patch: { x: child.x + 12, y: child.y + 4 } }]);
    const location = findNodeLocation(moved, child.id);
    expect(location?.node.x).toBe(child.x + 12);
    expect(location?.node.y).toBe(child.y + 4);
    expect(location?.ancestors[0]?.x).toBe(grouped.group.x);
    expect(location?.ancestors[0]?.y).toBe(grouped.group.y);
  });

  it("emits cubic and quadratic path commands from pen vertices", () => {
    const cubic = pathVerticesToD([
      { x: 0, y: 0, handleOut: { x: 10, y: 20 } },
      { x: 40, y: 0, handleOut: { x: 8, y: -10 } },
    ]);
    expect(cubic).toMatch(/C /);
    const quadratic = pathVerticesToD([
      { x: 0, y: 0, handleOut: { x: 12, y: 8 } },
      { x: 30, y: 10, handleOut: null },
    ]);
    expect(quadratic).toMatch(/Q /);
    const line = pathVerticesToD([
      { x: 0, y: 0, handleOut: null },
      { x: 10, y: 10, handleOut: null },
    ]);
    expect(line).toMatch(/L /);
    expect(line).not.toMatch(/[CQ] /);
  });
});
