import { describe, expect, it } from "vitest";
import {
  addNodes,
  booleanNodes,
  createEmptyDocument,
  firstFrame,
  groupNodes,
  updateNodes,
} from "../src/core/document.js";
import {
  addNodesOp,
  createDocumentFile,
  exportPngOp,
  openDocumentFile,
  updateNodesOp,
} from "../src/core/ops.js";
import { exportDocumentPng } from "../src/core/png.js";
import { documentFrameToSvg } from "../src/core/svg.js";
import { pngPixel, tempFile } from "./helpers.js";

describe("trial4 1: clip groups never paint outside the clip", () => {
  it("clips an oversized fill so it cannot cover the outline ring", () => {
    let doc = createEmptyDocument({ frame: { width: 140, height: 140, fill: "#ffffff" } });
    const added = addNodes(doc, [
      {
        type: "group",
        clip: true,
        children: [
          { type: "ellipse", x: 30, y: 30, width: 80, height: 80, fill: "#ffffff" },
          { type: "rect", x: 0, y: 0, width: 140, height: 140, fill: "#ffcc00" },
        ],
      },
    ]);
    const grouped = groupNodes(added.document, [added.nodes[0].id]);
    doc = updateNodes(grouped.document, [
      {
        id: grouped.group.id,
        patch: { outline: { stroke: "#111111", strokeWidth: 16, strokeLineJoin: "round" } },
      },
    ]);
    const png = exportDocumentPng(doc);
    const spill = pngPixel(png, 18, 70);
    expect(spill.r).toBeLessThan(40);
    expect(spill.g).toBeLessThan(40);
    const inside = pngPixel(png, 70, 70);
    expect(inside.r).toBeGreaterThan(200);
    expect(inside.g).toBeGreaterThan(150);
  });

  it("clips a 60px stroke ellipse so it does not show outside", () => {
    const doc = addNodes(createEmptyDocument({ frame: { width: 140, height: 140, fill: "#ffffff" } }), [
      {
        type: "group",
        clip: true,
        children: [
          { type: "ellipse", x: 30, y: 30, width: 80, height: 80, fill: "#3366ff" },
          {
            type: "ellipse",
            x: 30,
            y: 30,
            width: 80,
            height: 80,
            fill: null,
            stroke: "#111111",
            strokeWidth: 60,
          },
        ],
      },
    ]).document;
    const png = exportDocumentPng(doc);
    const outside = pngPixel(png, 12, 70);
    expect(outside.r).toBeGreaterThan(200);
    expect(outside.g).toBeGreaterThan(200);
    expect(outside.b).toBeGreaterThan(200);
  });

  it("clips a multiply-blend child so it cannot tint outside the silhouette", () => {
    const doc = addNodes(createEmptyDocument({ frame: { width: 120, height: 120, fill: "#ffffff" } }), [
      {
        type: "group",
        clip: true,
        children: [
          { type: "ellipse", x: 20, y: 20, width: 80, height: 80, fill: "#ffffff" },
          { type: "rect", x: 0, y: 0, width: 120, height: 120, fill: "#3366ff" },
          { type: "rect", x: 0, y: 0, width: 120, height: 40, fill: "#000000", blendMode: "multiply" },
        ],
      },
    ]).document;
    const png = exportDocumentPng(doc);
    const outside = pngPixel(png, 8, 20);
    expect(outside.r).toBeGreaterThan(200);
    expect(outside.g).toBeGreaterThan(200);
    expect(outside.b).toBeGreaterThan(200);
  });
});

describe("trial4 2: dropShadow works on clip groups", () => {
  it("casts a shadow below a clipped ellipse", () => {
    const doc = addNodes(createEmptyDocument({ frame: { width: 80, height: 80, fill: "#ffffff" } }), [
      {
        type: "group",
        clip: true,
        effects: [{ type: "dropShadow", x: 0, y: 10, blur: 2, color: "#000000", opacity: 1 }],
        children: [
          { type: "ellipse", x: 16, y: 8, width: 48, height: 48, fill: "#ffffff" },
          { type: "ellipse", x: 16, y: 8, width: 48, height: 48, fill: "#2244aa" },
        ],
      },
    ]).document;
    const svg = documentFrameToSvg(doc);
    expect(svg).toContain("feOffset");
    const png = exportDocumentPng(doc);
    const shadow = pngPixel(png, 40, 64);
    expect(shadow.r).toBeLessThan(180);
    expect(shadow.g).toBeLessThan(180);
    expect(shadow.b).toBeLessThan(180);
  });
});

describe("trial4 3: layout warnings use drawn bounds", () => {
  it("ignores overflow hidden by a clip", async () => {
    const file = await tempFile("clip-layout.design.json");
    await createDocumentFile(file, "Clip", { width: 200, height: 200, fill: "#ffffff" });
    await addNodesOp(file, [
      {
        type: "group",
        clip: true,
        children: [
          { type: "ellipse", x: 50, y: 50, width: 100, height: 100, fill: "#ffffff" },
          { type: "rect", x: -400, y: -400, width: 1000, height: 1000, fill: "#ff0000" },
        ],
      },
    ]);
    const result = await exportPngOp(file, file.replace(/\.design\.json$/, ".png"));
    expect(result.warnings).toEqual([]);
  });

  it("applies group rotation so a tall bar that fits after 90deg does not warn", async () => {
    const unrot = await tempFile("unrot.design.json");
    await createDocumentFile(unrot, "Bar", { width: 512, height: 512, fill: "#ffffff" });
    await addNodesOp(unrot, [{ type: "rect", x: 236, y: 16, width: 40, height: 460, fill: "#111111" }]);
    const unrotExport = await exportPngOp(unrot, unrot.replace(/\.design\.json$/, ".png"));
    expect(unrotExport.warnings.some((warning) => warning.code === "near_edge")).toBe(true);

    const rot = await tempFile("rot.design.json");
    await createDocumentFile(rot, "Bar", { width: 512, height: 512, fill: "#ffffff" });
    await addNodesOp(rot, [
      { type: "rect", x: 236, y: 16, width: 40, height: 460, fill: "#111111", rotation: 90 },
    ]);
    const rotExport = await exportPngOp(rot, rot.replace(/\.design\.json$/, ".png"));
    expect(rotExport.warnings).toEqual([]);
  });
});

describe("trial4 4–5: boolean radius stays local and keeps size", () => {
  it("unions a hub and 8 teeth with radius 13 without a giant lump", () => {
    const teeth = Array.from({ length: 8 }, (_, index) => ({
      type: "rect" as const,
      x: 70,
      y: 16,
      width: 20,
      height: 32,
      rotation: index * 45,
      pivotX: 10,
      pivotY: 64,
      fill: "#cc8800",
    }));
    const added = addNodes(createEmptyDocument({ frame: { width: 200, height: 200, fill: "#ffffff" } }), [
      { type: "ellipse", x: 40, y: 40, width: 80, height: 80, fill: "#cc8800" },
      ...teeth,
    ]);
    const ids = added.nodes.map((node) => node.id);
    const sharp = booleanNodes(added.document, ids, "union", 0);
    const rounded = booleanNodes(added.document, ids, "union", 13);
    const again = booleanNodes(sharp.document, [sharp.node.id], "union", 13);
    expect(rounded.node.width).toBeLessThan(160);
    expect(rounded.node.height).toBeLessThan(160);
    expect(again.node.width).toBeLessThan(160);
    expect(Math.abs(rounded.node.width - sharp.node.width)).toBeLessThan(4);
    expect(Math.abs(rounded.node.height - sharp.node.height)).toBeLessThan(4);
    const png = exportDocumentPng(rounded.document);
    const hub = pngPixel(png, 80, 80);
    expect(hub.r).toBeGreaterThan(150);
    const valley = pngPixel(png, 99, 34);
    const tooth = pngPixel(png, 80, 22);
    expect(tooth.r).toBeGreaterThan(150);
    expect(valley.r).toBeGreaterThan(200);
    expect(valley.g).toBeGreaterThan(200);
  });
});

describe("trial4 6: seam:false keeps the outer outline", () => {
  it("still outlines a clip group whose fill rect has seam:false", () => {
    let doc = createEmptyDocument({ frame: { width: 120, height: 120, fill: "#ffffff" } });
    const added = addNodes(doc, [
      {
        type: "group",
        clip: true,
        children: [
          { type: "ellipse", x: 20, y: 20, width: 80, height: 80, fill: "#ffffff" },
          { type: "ellipse", x: 20, y: 20, width: 80, height: 80, fill: "#3366cc", seam: false },
        ],
      },
    ]);
    const grouped = groupNodes(added.document, [added.nodes[0].id]);
    doc = updateNodes(grouped.document, [
      {
        id: grouped.group.id,
        patch: { outline: { stroke: "#111111", strokeWidth: 12, strokeLineJoin: "round" } },
      },
    ]);
    const png = exportDocumentPng(doc);
    const ring = pngPixel(png, 14, 60);
    expect(ring.r).toBeLessThan(40);
    expect(ring.g).toBeLessThan(40);
    expect(ring.b).toBeLessThan(40);
    const fill = pngPixel(png, 60, 60);
    expect(fill.b).toBeGreaterThan(120);
  });
});

describe("trial4 7: type patch, line box, nested child ids", () => {
  it("errors when patching type", async () => {
    const file = await tempFile("type-patch.design.json");
    await createDocumentFile(file, "T", { width: 80, height: 80, fill: "#ffffff" });
    const added = await addNodesOp(file, [{ type: "ellipse", x: 8, y: 8, width: 20, height: 20, fill: "#3366ff" }]);
    await expect(
      updateNodesOp(file, [{ id: added.ids[0]!.id, patch: { type: "rect" } }]),
    ).rejects.toThrow(/type/);
  });

  it("updates a line's width/height when endpoints change", () => {
    const added = addNodes(createEmptyDocument({ frame: { width: 80, height: 80, fill: "#ffffff" } }), [
      { type: "line", x: 0, y: 0, x1: 0, y1: 0, x2: 10, y2: 0, stroke: "#111111", strokeWidth: 2 },
    ]);
    const id = added.nodes[0].id;
    const doc = updateNodes(added.document, [{ id, patch: { x2: 60, y2: 30 } }]);
    const node = firstFrame(doc).children[0];
    expect(node.width).toBeGreaterThanOrEqual(60);
    expect(node.height).toBeGreaterThanOrEqual(30);
  });

  it("returns nested child ids from add_nodes", async () => {
    const file = await tempFile("nested-ids.design.json");
    await createDocumentFile(file, "N", { width: 80, height: 80, fill: "#ffffff" });
    const added = await addNodesOp(file, [
      {
        type: "group",
        children: [
          {
            type: "group",
            clip: true,
            children: [
              { type: "rect", x: 0, y: 0, width: 10, height: 10, fill: "#ff0000" },
              { type: "rect", x: 0, y: 0, width: 10, height: 10, fill: "#00ff00" },
            ],
          },
        ],
      },
    ]);
    expect(added.ids).toHaveLength(4);
    expect(added.ids[0].parent).toBeTruthy();
    expect(added.ids.filter((item) => item.parent === added.ids[0].id)).toHaveLength(1);
    const nestedGroup = added.ids.find((item) => item.parent === added.ids[0].id);
    expect(nestedGroup).toBeTruthy();
    expect(added.ids.filter((item) => item.parent === nestedGroup!.id)).toHaveLength(2);
    const loaded = await openDocumentFile(file);
    expect(firstFrame(loaded).children[0].type).toBe("group");
  });
});
