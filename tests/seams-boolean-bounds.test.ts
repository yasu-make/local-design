import { describe, expect, it } from "vitest";
import {
  addNodes,
  booleanNodes,
  createEmptyDocument,
  createNodeFromInput,
  firstFrame,
  groupNodes,
  updateNodes,
} from "../src/core/document.js";
import {
  addNodesOp,
  createDocumentFile,
  exportPngOp,
  exportSvgOp,
  openDocumentFile,
  updateNodesOp,
} from "../src/core/ops.js";
import { exportDocumentPng } from "../src/core/png.js";
import { documentFrameToSvg } from "../src/core/svg.js";
import { pngPixel, tempFile } from "./helpers.js";

function starPath(cx: number, cy: number, outer: number, inner: number, tips: number): string {
  const points: string[] = [];
  for (let i = 0; i < tips * 2; i += 1) {
    const radius = i % 2 === 0 ? outer : inner;
    const angle = -Math.PI / 2 + (i * Math.PI) / tips;
    points.push(`${cx + radius * Math.cos(angle)} ${cy + radius * Math.sin(angle)}`);
  }
  return `M ${points[0]} L ${points.slice(1).join(" L ")} Z`;
}

describe("trial3 1: seams skip edges covered by parts above", () => {
  it("does not draw a seam across a lid that covers the body", () => {
    let doc = createEmptyDocument({ frame: { width: 120, height: 100, fill: "#ffffff" } });
    const added = addNodes(doc, [
      { type: "rect", x: 20, y: 40, width: 80, height: 40, fill: "#cc3333" },
      { type: "rect", x: 10, y: 20, width: 100, height: 30, fill: "#3366cc" },
    ]);
    const grouped = groupNodes(
      added.document,
      added.nodes.map((node) => node.id),
    );
    doc = updateNodes(grouped.document, [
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
    expect(covered.b).toBeGreaterThan(covered.g);
    const exposed = pngPixel(png, 20, 62);
    expect(exposed.r + exposed.g + exposed.b).toBeLessThan(80 * 3);
  });
});

describe("trial3 2: boolean radius rounds convex and concave corners", () => {
  it("rounds a star's outer tips and an L's inner crotch", () => {
    const starDoc = addNodes(createEmptyDocument({ frame: { width: 80, height: 80, fill: "#ffffff" } }), [
      { type: "path", d: starPath(40, 40, 36, 14, 5), fill: "#cc2200" },
    ]);
    const starId = starDoc.nodes[0].id;
    const sharpStar = booleanNodes(starDoc.document, [starId], "union", 0);
    const roundStar = booleanNodes(starDoc.document, [starId], "union", 10);
    const sharpTip = pngPixel(exportDocumentPng(sharpStar.document), 40, 5);
    expect(sharpTip.r).toBeGreaterThan(150);
    expect(roundStar.node.width).toBeCloseTo(sharpStar.node.width, 0);
    expect(roundStar.node.height).toBeCloseTo(sharpStar.node.height, 0);
    expect(roundStar.node.d).toMatch(/[CcAaQq]/);
    const starCore = pngPixel(exportDocumentPng(roundStar.document), 40, 40);
    expect(starCore.r).toBeGreaterThan(150);

    const added = addNodes(createEmptyDocument({ frame: { width: 80, height: 80, fill: "#ffffff" } }), [
      { type: "rect", x: 8, y: 8, width: 48, height: 24, fill: "#cc2200" },
      { type: "rect", x: 8, y: 8, width: 24, height: 48, fill: "#cc2200" },
    ]);
    const ids = added.nodes.map((node) => node.id);
    const rounded = booleanNodes(added.document, ids, "union", 10);
    const crotch = pngPixel(exportDocumentPng(rounded.document), 33, 33);
    expect(crotch.r).toBeGreaterThan(150);
    expect(crotch.g).toBeLessThan(80);
  });
});

describe("trial3 3: path bbox updates when d is patched", () => {
  it("recomputes width/height from d so glow is not clipped", () => {
    const added = addNodes(createEmptyDocument({ frame: { width: 140, height: 140, fill: "#ffffff" } }), [
      {
        type: "path",
        x: 20,
        y: 20,
        width: 20,
        height: 20,
        d: "M 0 0 H 20 V 20 H 0 Z",
        fill: "#2244aa",
        effects: [{ type: "outerGlow", blur: 8, color: "#00ffff", opacity: 1 }],
      },
    ]);
    const id = added.nodes[0].id;
    const doc = updateNodes(added.document, [{ id, patch: { d: "M 0 0 H 90 V 90 H 0 Z" } }]);
    const node = firstFrame(doc).children[0];
    expect(node.width).toBeGreaterThanOrEqual(90);
    expect(node.height).toBeGreaterThanOrEqual(90);
    const png = exportDocumentPng(doc);
    const far = pngPixel(png, 100, 60);
    expect(far.b).toBeGreaterThan(80);
  });

  it("keeps an explicit width/height patch", () => {
    const added = addNodes(createEmptyDocument({ frame: { width: 80, height: 80, fill: "#ffffff" } }), [
      { type: "path", x: 0, y: 0, width: 20, height: 20, d: "M 0 0 H 20 V 20 H 0 Z", fill: "#111111" },
    ]);
    const id = added.nodes[0].id;
    const doc = updateNodes(added.document, [{ id, patch: { d: "M 0 0 H 90 V 90 H 0 Z", width: 40, height: 40 } }]);
    const node = firstFrame(doc).children[0];
    expect(node.width).toBe(40);
    expect(node.height).toBe(40);
  });
});

describe("trial3 4: group scale pivots on path content center", () => {
  it("scales a frame-absolute path around its d center", () => {
    const doc = addNodes(createEmptyDocument({ frame: { width: 240, height: 240, fill: "#ffffff" } }), [
      {
        type: "group",
        scaleX: 1.3,
        scaleY: 1.3,
        children: [{ type: "path", x: 0, y: 0, d: "M 80 80 H 160 V 160 H 80 Z", fill: "#111111" }],
      },
    ]).document;
    const png = exportDocumentPng(doc);
    const center = pngPixel(png, 120, 120);
    expect(center.r).toBeLessThan(40);
    const expanded = pngPixel(png, 70, 70);
    expect(expanded.r).toBeLessThan(40);
    const outside = pngPixel(png, 50, 50);
    expect(outside.r).toBeGreaterThan(200);
  });
});

describe("trial3 5: decor skips outline and warns when the body is decor", () => {
  it("warns when an outlined group's only children are decor", async () => {
    const file = await tempFile("decor-warn.design.json");
    await createDocumentFile(file, "Decor", { width: 80, height: 80, fill: "#ffffff" });
    const added = await addNodesOp(file, [
      {
        type: "group",
        outline: { stroke: "#111111", strokeWidth: 8, detail: true },
        children: [{ type: "ellipse", x: 10, y: 10, width: 40, height: 40, fill: "#3366ff", role: "decor" }],
      },
    ]);
    expect(added.warnings.some((warning) => warning.code === "decor_all")).toBe(true);
    const svg = documentFrameToSvg(await openDocumentFile(file));
    expect(svg).not.toMatch(/stroke-width="/);
  });
});

describe("trial3 6: outer glow does not tint enclosed holes", () => {
  it("keeps a ring hole free of cyan glow", () => {
    const added = addNodes(createEmptyDocument({ frame: { width: 80, height: 80, fill: "#ffffff" } }), [
      { type: "ellipse", x: 8, y: 8, width: 64, height: 64, fill: "#3366ff" },
      { type: "ellipse", x: 24, y: 24, width: 32, height: 32, fill: "#00ff00" },
    ]);
    const cut = booleanNodes(
      added.document,
      added.nodes.map((node) => node.id),
      "subtract",
    );
    const doc = updateNodes(cut.document, [
      {
        id: cut.node.id,
        patch: { effects: [{ type: "outerGlow", blur: 8, spread: 1, color: "#00ffff", opacity: 1 }] },
      },
    ]);
    const png = exportDocumentPng(doc);
    const hole = pngPixel(png, 40, 40);
    expect(hole.r).toBeGreaterThan(200);
    expect(hole.g).toBeGreaterThan(200);
    expect(hole.b).toBeGreaterThan(200);
    const ring = pngPixel(png, 16, 40);
    expect(ring.b).toBeGreaterThan(80);
  });
});

describe("trial3 7: response quirks, zero arcs, clip stroke", () => {
  it("does not list group children at the top level of update_nodes", async () => {
    const file = await tempFile("update-group.design.json");
    await createDocumentFile(file, "G", { width: 80, height: 80, fill: "#ffffff" });
    const added = await addNodesOp(file, [
      {
        type: "group",
        children: [
          { type: "rect", x: 4, y: 4, width: 20, height: 20, fill: "#ff0000" },
          { type: "rect", x: 12, y: 12, width: 20, height: 20, fill: "#00ff00" },
        ],
      },
    ]);
    const groupId = added.ids[0].id;
    const updated = await updateNodesOp(file, [{ id: groupId, patch: { name: "Body" } }]);
    expect(updated.nodes).toBeUndefined();
    expect(updated.ids.map((item) => item.id)).toEqual([groupId]);
    const full = await updateNodesOp(file, [{ id: groupId, patch: { name: "Body" } }], "full");
    const node = full.nodes?.[0];
    expect(node && "children" in node ? node.children : undefined).toHaveLength(2);
    expect(node && "childIds" in node ? node.childIds : undefined).toBeUndefined();
  });

  it("does not re-base group x/y or children when auto-sizing", () => {
    const node = createNodeFromInput({
      type: "group",
      children: [{ type: "rect", x: 40, y: 10, width: 20, height: 24, fill: "#111111" }],
    });
    expect(node.x).toBe(0);
    expect(node.y).toBe(0);
    expect(node.width).toBe(60);
    expect(node.height).toBe(34);
    expect(node.type).toBe("group");
    if (node.type === "group") {
      expect(node.children[0].x).toBe(40);
      expect(node.children[0].y).toBe(10);
    }
  });

  it("rejects a zero-length arc", () => {
    expect(() => createNodeFromInput({ type: "path", d: "M0 0 A 0 0 0 0 0 10 0" })).toThrow(/zero-length arc|rx and ry/);
  });

  it("does not let a thick stroke in a clip group paint outside the clip", () => {
    const doc = addNodes(createEmptyDocument({ frame: { width: 120, height: 120, fill: "#ffffff" } }), [
      {
        type: "group",
        clip: true,
        children: [
          { type: "ellipse", x: 20, y: 20, width: 80, height: 80, fill: "#ffffff" },
          {
            type: "ellipse",
            x: 20,
            y: 20,
            width: 80,
            height: 80,
            fill: null,
            stroke: "#111111",
            strokeWidth: 20,
          },
        ],
      },
    ]).document;
    const png = exportDocumentPng(doc);
    const outside = pngPixel(png, 12, 60);
    expect(outside.r).toBeGreaterThan(200);
    expect(outside.g).toBeGreaterThan(200);
    expect(outside.b).toBeGreaterThan(200);
  });
});

describe("trial3 8: export warns when content is near the edge or off-center", () => {
  it("warns for a corner-hugging rect and stays quiet for a centered one", async () => {
    const edgeFile = await tempFile("edge.design.json");
    await createDocumentFile(edgeFile, "Edge", { width: 200, height: 200, fill: "#ffffff" });
    await addNodesOp(edgeFile, [{ type: "rect", x: 0, y: 0, width: 40, height: 40, fill: "#111111" }]);
    const edge = await exportPngOp(edgeFile, edgeFile.replace(/\.design\.json$/, "-edge.png"));
    expect(edge.warnings.some((warning) => warning.code === "near_edge")).toBe(true);
    expect(edge.warnings.some((warning) => warning.code === "off_center")).toBe(true);

    const centerFile = await tempFile("center.design.json");
    await createDocumentFile(centerFile, "Center", { width: 200, height: 200, fill: "#ffffff" });
    await addNodesOp(centerFile, [{ type: "rect", x: 60, y: 60, width: 80, height: 80, fill: "#111111" }]);
    const center = await exportSvgOp(centerFile, centerFile.replace(/\.design\.json$/, "-center.svg"));
    expect(center.warnings).toEqual([]);
  });
});
