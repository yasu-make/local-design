import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { PNG } from "pngjs";
import {
  addNodes,
  booleanNodes,
  createEmptyDocument,
  createNodeFromInput,
  groupNodes,
  updateNodes,
} from "../src/core/document.js";
import { suggestKey } from "../src/core/keys.js";
import {
  addNodesOp,
  createDocumentFile,
  exportPngOp,
  updateNodesOp,
} from "../src/core/ops.js";
import { exportDocumentPng } from "../src/core/png.js";
import { designNodeSchema } from "../src/core/schema.js";
import { compactValue, toMcpJson } from "../src/core/serialize.js";
import { nodePivot } from "../src/core/transform.js";
import { TOOL_DESCRIPTIONS } from "../src/mcp/descriptions.js";
import { helpTopic } from "../src/mcp/help.js";
import { diffPng, pngPixel, tempFile } from "./helpers.js";

function countDark(png: PNG, x0: number, y0: number, x1: number, y1: number, max = 55): number {
  let n = 0;
  for (let y = y0; y <= y1; y += 1) {
    for (let x = x0; x <= x1; x += 1) {
      const idx = (png.width * y + x) * 4;
      if (png.data[idx] < max && png.data[idx + 1] < max && png.data[idx + 2] < max) n += 1;
    }
  }
  return n;
}

function potionDoc(options: { detail: boolean; liquidSeam?: boolean; liquidRole?: "shape" | "decor"; pathSeam?: boolean }) {
  return addNodes(createEmptyDocument({ frame: { width: 200, height: 240, fill: "#ffffff" } }), [
    {
      type: "group",
      name: "bottle",
      outline: {
        stroke: "#111111",
        strokeWidth: 14,
        strokeLineJoin: "round",
        detail: options.detail,
        detailWidth: 4,
      },
      children: [
        {
          type: "group",
          name: "liquid",
          x: 50,
          y: 70,
          clip: true,
          seam: options.liquidSeam,
          role: options.liquidRole,
          children: [
            { type: "ellipse", x: 0, y: 0, width: 100, height: 130, fill: "#ffffff" },
            {
              type: "ellipse",
              name: "liquid-fill",
              x: 0,
              y: 0,
              width: 100,
              height: 130,
              fill: "#3d0066",
              seam: options.pathSeam,
            },
          ],
        },
        {
          type: "ellipse",
          name: "glass-back",
          x: 40,
          y: 50,
          width: 120,
          height: 170,
          fill: {
            type: "radial",
            cx: 0.35,
            cy: 0.25,
            r: 0.85,
            stops: [
              { offset: 0, color: "#c8ecff66" },
              { offset: 1, color: "#6ab0e666" },
            ],
          },
        },
      ],
    },
  ]).document;
}

describe("1: minimal editing responses", () => {
  it("returns ids with parent and omits nodes by default", async () => {
    const file = await tempFile("min-edit.design.json");
    await createDocumentFile(file, "M", { width: 80, height: 80, fill: "#ffffff" });
    const added = await addNodesOp(file, [
      {
        type: "group",
        children: [{ type: "rect", x: 4, y: 4, width: 10, height: 10, fill: "#ff0000" }],
      },
    ]);
    expect(added.nodes).toBeUndefined();
    expect(added.ids.length).toBe(2);
    expect(added.ids[0].parent).toBeTruthy();
    expect(added.ids[1].parent).toBe(added.ids[0].id);
    const json = toMcpJson(added);
    expect(json).not.toContain("\n");
    expect(json.length).toBeLessThan(400);
  });

  it("keeps a one-property update under the size budget", async () => {
    const file = await tempFile("one-prop.design.json");
    await createDocumentFile(file, "M", { width: 80, height: 80, fill: "#ffffff" });
    const added = await addNodesOp(file, [{ type: "rect", x: 8, y: 8, width: 20, height: 12, fill: "#3366ff" }]);
    const updated = await updateNodesOp(file, [{ id: added.ids[0].id, patch: { x: 10 } }]);
    const json = toMcpJson(updated);
    expect(updated.nodes).toBeUndefined();
    expect(json.length).toBeLessThan(250);
    expect(JSON.parse(json).ids[0].id).toBe(added.ids[0].id);
  });

  it("returns only the patched node ids, not descendants", async () => {
    const file = await tempFile("patch-ids.design.json");
    await createDocumentFile(file, "P", { width: 80, height: 80, fill: "#ffffff" });
    const added = await addNodesOp(file, [
      {
        type: "group",
        children: [{ type: "rect", x: 4, y: 4, width: 10, height: 10, fill: "#ff0000" }],
      },
    ]);
    const groupId = added.ids[0].id;
    const updated = await updateNodesOp(file, [{ id: groupId, patch: { name: "Body" } }]);
    expect(updated.ids).toMatchObject([{ id: groupId, parent: updated.ids[0].parent }]);
    expect(updated.ids).toHaveLength(1);
  });
});

describe("2: compact JSON serializer", () => {
  it("omits defaults, rounds floats, and never keeps childIds with children", () => {
    const compact = compactValue({
      id: "n1",
      type: "group",
      rotation: 0,
      scaleX: 1,
      visible: true,
      opacity: 1,
      clip: false,
      outline: null,
      effects: [],
      x: 1.234,
      y: 2,
      children: [{ id: "n2", type: "rect" }],
      childIds: ["n2"],
      childCount: 1,
    }) as Record<string, unknown>;
    expect(compact.rotation).toBeUndefined();
    expect(compact.scaleX).toBeUndefined();
    expect(compact.childIds).toBeUndefined();
    expect(compact.childCount).toBeUndefined();
    expect(compact.children).toHaveLength(1);
    expect(compact.x).toBe(1.23);
    expect(toMcpJson(compact)).not.toMatch(/\n\s/);
  });

  it("omits every value the document schema fills in", () => {
    const parsed = designNodeSchema.parse({
      id: "g",
      name: "G",
      type: "group",
      x: 4,
      y: 4,
      width: 10,
      height: 10,
      rotation: 0,
      opacity: 1,
      visible: true,
      locked: false,
      fill: null,
      stroke: null,
      strokeWidth: 0,
      children: [],
      effects: [{ type: "dropShadow", x: 0, y: 2, blur: 4, color: "#000000" }, { type: "outerGlow", blur: 3, color: "#ffffff" }],
    });
    expect(compactValue(parsed)).toEqual({
      id: "g",
      name: "G",
      type: "group",
      x: 4,
      y: 4,
      width: 10,
      height: 10,
      fill: null,
      stroke: null,
      strokeWidth: 0,
      children: [],
      effects: [{ type: "dropShadow", x: 0, y: 2, blur: 4, color: "#000000" }, { type: "outerGlow", blur: 3, color: "#ffffff" }],
    });
  });
});

describe("3: strict patches and suggestions", () => {
  it("rejects unknown keys with an edit-distance suggestion", async () => {
    const file = await tempFile("strict.design.json");
    await createDocumentFile(file, "S", { width: 80, height: 80, fill: "#ffffff" });
    const added = await addNodesOp(file, [{ type: "rect", x: 4, y: 4, width: 10, height: 10, fill: "#3366ff" }]);
    await expect(updateNodesOp(file, [{ id: added.ids[0].id, patch: { fil: "#ff0000" } }])).rejects.toThrow(
      /Unknown key "fil".*fill/,
    );
    await expect(updateNodesOp(file, [{ id: added.ids[0].id, patch: { colour: "#ff0000" } }])).rejects.toThrow(
      /Unknown key "colour".*color/,
    );
    await expect(addNodesOp(file, [{ type: "rect", fil: "#00ff00" } as never])).rejects.toThrow(/Unknown key "fil".*fill/);
    expect(suggestKey("fil", ["fill", "stroke"])).toBe("fill");
    expect(suggestKey("colour", ["fill", "color"])).toBe("color");
    expect(suggestKey("scales", ["path", "outDir", "sizes"])).toBe("sizes");
    expect(suggestKey("scale", ["path", "outPath", "size"])).toBe("size");
    expect(suggestKey("scale", ["path"])).toBeUndefined();
  });
});

describe("4: numeric layout warnings and unchanged export", () => {
  it("returns off_center and near_edge objects with numbers", async () => {
    const file = await tempFile("warn.design.json");
    await createDocumentFile(file, "W", { width: 200, height: 200, fill: "#ffffff" });
    await addNodesOp(file, [{ type: "rect", x: 0, y: 0, width: 40, height: 40, fill: "#111111" }]);
    const pngPath = file.replace(/\.design\.json$/, ".png");
    const first = await exportPngOp(file, pngPath);
    expect(first.unchangedSincePrevious).toBe(false);
    const edge = first.warnings.find((warning) => warning.code === "near_edge");
    const center = first.warnings.find((warning) => warning.code === "off_center");
    expect(edge && "contentBounds" in edge ? edge.contentBounds : null).toHaveLength(4);
    expect(center && "dx" in center ? typeof center.dx : null).toBe("number");
    expect(center && "suggest" in center ? center.suggest.patch : null).toBeTruthy();
    const second = await exportPngOp(file, pngPath);
    expect(second.unchangedSincePrevious).toBe(true);
  });
});

describe("5: slimmer tool descriptions", () => {
  it("keeps add_nodes and the tools/list description budget small", () => {
    expect(TOOL_DESCRIPTIONS.add_nodes.length).toBeLessThanOrEqual(2500);
    const total = Object.values(TOOL_DESCRIPTIONS).reduce((sum, text) => sum + text.length, 0);
    expect(total).toBeLessThan(8000);
    expect(helpTopic("gradients").text.toLowerCase()).toContain("linear");
    expect(helpTopic("outline").text.toLowerCase()).toContain("seam");
  });
});

describe("6-7: glass silhouette and seam:false", () => {
  it("does not show an inner-body outline through translucent glass", () => {
    const glass = exportDocumentPng(potionDoc({ detail: false }));
    const png = PNG.sync.read(glass);
    expect(countDark(png, 152, 122, 157, 148, 60)).toBeLessThan(8);
    const sample = pngPixel(glass, 154, 135);
    expect(sample.r + sample.g + sample.b).toBeGreaterThan(200);
    const decor = exportDocumentPng(potionDoc({ detail: false, liquidRole: "decor" }));
    expect(diffPng(glass, decor).mismatch).toBe(0);
  });

  it("lets seam:false on a clip group and on its path remove that part's seams", () => {
    const gift = (seam?: boolean, pathSeam?: boolean) =>
      addNodes(createEmptyDocument({ frame: { width: 120, height: 120, fill: "#ffffff" } }), [
        {
          type: "group",
          outline: { stroke: "#111111", strokeWidth: 8, strokeLineJoin: "round", detail: true, detailWidth: 4 },
          children: [
            {
              type: "group",
              x: 20,
              y: 50,
              clip: true,
              seam,
              children: [
                { type: "rect", x: 0, y: 0, width: 80, height: 50, fill: "#000000" },
                { type: "rect", x: 0, y: 0, width: 80, height: 50, fill: "#e8b923", seam: pathSeam },
              ],
            },
            {
              type: "group",
              x: 16,
              y: 30,
              clip: true,
              children: [
                { type: "rect", x: 0, y: 0, width: 88, height: 24, fill: "#000000" },
                { type: "rect", x: 0, y: 0, width: 88, height: 24, fill: "#c0392b" },
              ],
            },
          ],
        },
      ]).document;
    const giftSeams = exportDocumentPng(gift());
    const giftGroupOff = exportDocumentPng(gift(false));
    const giftPathOff = exportDocumentPng(gift(undefined, false));
    expect(diffPng(giftSeams, giftGroupOff).mismatch).toBeGreaterThan(0);
    expect(diffPng(giftSeams, giftPathOff).mismatch).toBeGreaterThan(0);
  });

  it("keeps boolean-subtract handle holes on the main 6px seam, not a thick outline ring", () => {
    const added = addNodes(createEmptyDocument({ frame: { width: 160, height: 180, fill: "#ffffff" } }), [
      { type: "ellipse", x: 8, y: 20, width: 56, height: 80, fill: "#f0c14b" },
      { type: "ellipse", x: 22, y: 36, width: 28, height: 48, fill: "#00ff00" },
      { type: "ellipse", x: 48, y: 24, width: 88, height: 120, fill: "#f0c14b" },
    ]);
    const loop = booleanNodes(added.document, [added.nodes[0].id, added.nodes[1].id], "subtract");
    const grouped = groupNodes(loop.document, [loop.node.id, added.nodes[2].id]);
    const doc = updateNodes(grouped.document, [
      {
        id: grouped.group.id,
        patch: {
          outline: { stroke: "#111111", strokeWidth: 14, strokeLineJoin: "round", detail: true, detailWidth: 6 },
        },
      },
    ]);
    const png = exportDocumentPng(doc);
    const seam = pngPixel(png, 24, 60);
    expect(seam.r).toBeLessThan(50);
    for (const x of [26, 28, 30, 32, 34, 36]) {
      const hole = pngPixel(png, x, 60);
      expect(hole.r + hole.g + hole.b, `x=${x}`).toBeGreaterThan(600);
    }
    const img = PNG.sync.read(png);
    expect(countDark(img, 26, 50, 36, 70, 60)).toBeLessThan(80);
  });

  it("rotates a clip group around the unclipped content center", () => {
    const doc = addNodes(createEmptyDocument({ frame: { width: 200, height: 200, fill: "#ffffff" } }), [
      {
        type: "group",
        x: 20,
        y: 20,
        rotation: 90,
        children: [
          {
            type: "group",
            clip: true,
            children: [
              { type: "ellipse", x: 0, y: 0, width: 80, height: 80, fill: "#ffffff" },
              { type: "rect", x: 0, y: 0, width: 80, height: 200, fill: "#111111" },
            ],
          },
        ],
      },
    ]).document;
    const png = exportDocumentPng(doc);
    const moved = pngPixel(png, 120, 120);
    expect(moved.r + moved.g + moved.b).toBeLessThan(80);
    const unmoved = pngPixel(png, 60, 60);
    expect(unmoved.r + unmoved.g + unmoved.b).toBeGreaterThan(600);
  });

  it("warns when seam is patched but outline.detail is off", async () => {
    const file = await tempFile("seam-warn.design.json");
    await createDocumentFile(file, "S", { width: 200, height: 240, fill: "#ffffff" });
    const added = await addNodesOp(file, [
      {
        type: "group",
        outline: { stroke: "#111111", strokeWidth: 10, detail: false },
        children: [{ type: "ellipse", x: 20, y: 20, width: 80, height: 80, fill: "#3366ff" }],
      },
    ]);
    const childId = added.ids.find((item) => item.parent === added.ids[0].id)!.id;
    const updated = await updateNodesOp(file, [{ id: childId, patch: { seam: false } }]);
    expect(updated.warnings.some((warning) => warning.code === "seam_no_effect")).toBe(true);
  });
});

describe("8: content bounds after clip", () => {
  it("reports path and line boxes from content, not the origin", () => {
    const offset = createNodeFromInput({ type: "path", d: "M 116 10 H 396 V 40 H 116 Z", fill: "#111111" });
    expect(offset.width).toBe(280);
    expect(offset.height).toBe(30);
    const diamond = createNodeFromInput({ type: "path", d: "M 0 -40 L 40 0 L 0 40 L -40 0 Z", fill: "#111111" });
    expect(diamond.width).toBe(80);
    expect(diamond.height).toBe(80);
    const line = createNodeFromInput({
      type: "line",
      x1: 232,
      y1: 128,
      x2: 232,
      y2: 176,
      stroke: "#111111",
    });
    expect(line.width).toBe(1);
    expect(line.height).toBe(48);
  });

  it("sizes a clip group from the mask, not overflowing children", () => {
    const node = createNodeFromInput({
      type: "group",
      clip: true,
      children: [
        { type: "ellipse", x: 0, y: 0, width: 360, height: 360, fill: "#ffffff" },
        { type: "rect", x: 0, y: 0, width: 460, height: 530, fill: "#111111" },
      ],
    });
    expect(node.width).toBe(360);
    expect(node.height).toBe(360);
  });

  it("keeps rotation pivot on the unclipped content center", () => {
    const node = createNodeFromInput({
      type: "group",
      rotation: 20,
      scaleX: 1.1,
      children: [
        {
          type: "group",
          clip: true,
          children: [
            { type: "ellipse", x: 0, y: 0, width: 360, height: 360, fill: "#ffffff" },
            { type: "rect", x: 0, y: 0, width: 460, height: 530, fill: "#111111" },
          ],
        },
      ],
    });
    expect(node.width).toBe(360);
    expect(node.height).toBe(360);
    const pivot = nodePivot(node);
    expect(pivot.x).toBeCloseTo(230);
    expect(pivot.y).toBeCloseTo(265);
  });

  it("does not warn that a small decor highlight is the largest child", async () => {
    const file = await tempFile("decor-size.design.json");
    await createDocumentFile(file, "D", { width: 400, height: 400, fill: "#ffffff" });
    const added = await addNodesOp(file, [
      {
        type: "group",
        outline: { stroke: "#111111", strokeWidth: 8, detail: true },
        children: [
          { type: "ellipse", x: 40, y: 40, width: 200, height: 200, fill: "#3366ff" },
          {
            type: "path",
            role: "decor",
            d: "M 116 10 H 396 V 40 H 116 Z",
            fill: "#ffffff",
          },
        ],
      },
    ]);
    const updated = await updateNodesOp(file, [{ id: added.ids[0].id, patch: { name: "Bottle" } }]);
    expect(updated.warnings.some((warning) => warning.code === "decor_largest")).toBe(false);
  });
});

describe("export hash is byte-stable for the unchanged flag", () => {
  it("reads back the same PNG after a no-op re-export", async () => {
    const file = await tempFile("hash.design.json");
    await createDocumentFile(file, "H", { width: 40, height: 40, fill: "#ffffff" });
    await addNodesOp(file, [{ type: "rect", x: 8, y: 8, width: 16, height: 16, fill: "#111111" }]);
    const out = file.replace(/\.design\.json$/, ".png");
    await exportPngOp(file, out);
    const first = await readFile(out);
    const second = await exportPngOp(file, out);
    expect(second.unchangedSincePrevious).toBe(true);
    expect(await readFile(out)).toEqual(first);
  });
});
