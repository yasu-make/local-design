import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import pixelmatch from "pixelmatch";
import { PNG } from "pngjs";
import { describe, expect, it } from "vitest";
import { DEFAULTS } from "../src/constants.js";
import {
  addNodes,
  booleanNodes,
  createEmptyDocument,
  createNodeFromInput,
  firstFrame,
  groupNodes,
  reorderNodes,
  ungroupNode,
  updateNodes,
} from "../src/core/document.js";
import { isExportTransparent } from "../src/core/export-flags.js";
import { AssetPathError, resolveDocumentAssetPath } from "../src/core/images.js";
import { loadDocumentFile } from "../src/core/io.js";
import { exportDocumentPng, exportFramePng } from "../src/core/png.js";
import { documentFrameToSvg, frameToSvg } from "../src/core/svg.js";
import type { Frame } from "../src/core/types.js";
import { apiFetch, listenApi, pngPixel, ROOT } from "./helpers.js";

function clipPathBlocks(svg: string): string[] {
  return svg.match(/<clipPath\b[\s\S]*?<\/clipPath>/g) ?? [];
}

describe("1: exterior outline does not paint inside the fill", () => {
  it("keeps fill inside and outline outside a group silhouette", () => {
    let doc = createEmptyDocument({ frame: { width: 80, height: 80, fill: "#ffffff" } });
    const added = addNodes(doc, [{ type: "rect", x: 20, y: 20, width: 40, height: 40, fill: "#0000ff" }]);
    const grouped = groupNodes(added.document, [added.nodes[0].id]);
    doc = updateNodes(grouped.document, [
      { id: grouped.group.id, patch: { outline: { stroke: "#ff0000", strokeWidth: 8, strokeLineJoin: "round" } } },
    ]);
    const png = exportDocumentPng(doc);
    const inside = pngPixel(png, 40, 40);
    expect(inside.b).toBeGreaterThan(180);
    expect(inside.r).toBeLessThan(80);
    const outside = pngPixel(png, 16, 40);
    expect(outside.r).toBeGreaterThan(180);
    expect(outside.b).toBeLessThan(80);
  });
});

describe("2: /api/asset stays inside the document directory", () => {
  it("rejects absolute paths and parent segments", () => {
    const docPath = "/tmp/local-design-doc/icon.design.json";
    expect(() => resolveDocumentAssetPath("/etc/passwd", docPath)).toThrow(AssetPathError);
    expect(() => resolveDocumentAssetPath("../secret.png", docPath)).toThrow(AssetPathError);
    expect(resolveDocumentAssetPath("dot.png", docPath)).toMatch(/local-design-doc[/\\]dot\.png$/);
  });

  it("returns 403 for paths outside the document directory", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "ld-asset-"));
    const file = path.join(dir, "doc.design.json");
    await writeFile(file, "{}");
    const api = await listenApi(dir);
    try {
      const url = `${api.url}/api/asset?file=${encodeURIComponent(file)}&src=${encodeURIComponent("../outside.png")}`;
      const res = await apiFetch(url, api.token);
      expect(res.status).toBe(403);
    } finally {
      await api.close();
    }
  });
});

describe("3: null frame fill exports transparent by default", () => {
  it("treats fill null as transparent even when transparent is omitted", () => {
    const frame = firstFrame(createEmptyDocument({ frame: { width: 16, height: 16, fill: null } }));
    expect(isExportTransparent(frame)).toBe(true);
    expect(isExportTransparent(frame, true)).toBe(true);
    expect(isExportTransparent({ ...frame, fill: "#ffffff" }, false)).toBe(false);
    const png = exportFramePng(frame);
    expect(pngPixel(png, 0, 0).a).toBe(0);
    const svg = frameToSvg(frame);
    expect(svg).not.toMatch(/data-frame-bg/);
  });
});

describe("4: ungroup bakes group scale and rotation", () => {
  it("applies ancestor scale and rotation onto children", () => {
    let doc = createEmptyDocument({ frame: { width: 200, height: 200, fill: "#ffffff" } });
    const added = addNodes(doc, [{ type: "rect", x: 10, y: 10, width: 20, height: 10, fill: "#228822" }]);
    const grouped = groupNodes(added.document, [added.nodes[0].id]);
    doc = updateNodes(grouped.document, [{ id: grouped.group.id, patch: { rotation: 30, scaleX: 2, scaleY: 0.5 } }]);
    doc = ungroupNode(doc, grouped.group.id);
    const child = firstFrame(doc).children[0];
    expect(child.rotation).toBeCloseTo(30, 5);
    expect(child.scaleX).toBeCloseTo(2, 5);
    expect(child.scaleY).toBeCloseTo(0.5, 5);
  });
});

describe("5: effects composite from the original source", () => {
  it("reads SourceAlpha per outer effect without nesting filters", () => {
    const doc = addNodes(createEmptyDocument({ frame: { width: 80, height: 80, fill: "#ffffff" } }), [
      {
        type: "rect",
        x: 20,
        y: 12,
        width: 24,
        height: 24,
        fill: "#3366ff",
        effects: [
          { type: "dropShadow", x: 0, y: 10, blur: 2, color: "#000000", opacity: 1 },
          { type: "outerGlow", blur: 4, color: "#00ffff", opacity: 1 },
        ],
      },
    ]).document;
    const svg = documentFrameToSvg(doc);
    expect(svg.match(/<filter\b/g)?.length).toBeGreaterThanOrEqual(1);
    expect(svg).not.toMatch(/<filter\b[^>]*>[^<]*<filter\b/);
    expect(svg.match(/in="SourceAlpha"/g)?.length).toBeGreaterThanOrEqual(2);
  });
});

describe("6: 8-digit hex gradient stops emit stop-opacity", () => {
  it("writes stop-opacity for #RRGGBBAA", () => {
    const doc = addNodes(createEmptyDocument({ frame: { width: 40, height: 40, fill: "#ffffff" } }), [
      {
        type: "rect",
        x: 0,
        y: 0,
        width: 40,
        height: 40,
        fill: {
          type: "linear",
          angle: 0,
          stops: [
            { offset: 0, color: "#ffffffcc" },
            { offset: 1, color: "#ffffff00" },
          ],
        },
      },
    ]).document;
    const svg = documentFrameToSvg(doc);
    expect(svg).toContain("stop-opacity");
  });
});

describe("7: v0.1 golden PNG from the pre-PR renderer", () => {
  /** Dark ink in a region, in fully dark pixels. */
  function ink(png: PNG, box: { x: number; y: number; width: number; height: number }): number {
    let sum = 0;
    for (let y = box.y; y < box.y + box.height; y += 1) {
      for (let x = box.x; x < box.x + box.width; x += 1) {
        const i = (y * png.width + x) * 4;
        sum += 255 - (png.data[i] + png.data[i + 1] + png.data[i + 2]) / 3;
      }
    }
    return sum / 255;
  }

  /**
   * Shapes must match the golden outside the letter's box. The golden "A" was drawn with another
   * font, so inside its box only the amount of ink is compared. Writes a diff image on a mismatch.
   */
  async function goldenMismatch(frame: Frame): Promise<string | null> {
    const actual = PNG.sync.read(exportFramePng(frame));
    const golden = PNG.sync.read(await readFile(path.join(ROOT, "fixtures/v0.1-render.golden.png")));
    const letter = { x: 96, y: 48, width: 36, height: 32 };
    const diff = new PNG({ width: golden.width, height: golden.height });
    pixelmatch(actual.data, golden.data, diff.data, golden.width, golden.height, { threshold: DEFAULTS.pixelMatchTolerance });
    let outside = 0;
    for (let y = 0; y < golden.height; y += 1) {
      for (let x = 0; x < golden.width; x += 1) {
        const inLetter = x >= letter.x && x < letter.x + letter.width && y >= letter.y && y < letter.y + letter.height;
        const i = (y * golden.width + x) * 4;
        if (!inLetter && diff.data[i] === 255 && diff.data[i + 1] === 0 && diff.data[i + 2] === 0) outside += 1;
      }
    }
    const inkRatio = ink(actual, letter) / ink(golden, letter);
    const problems = [
      outside / (golden.width * golden.height) >= 0.002 ? `${outside} px differ outside the letter` : "",
      Math.abs(inkRatio - 1) > 0.5 ? `letter ink is ${inkRatio.toFixed(2)}x the golden` : "",
    ].filter(Boolean);
    if (problems.length === 0) return null;
    const out = path.join(ROOT, "test-results", "v0.1-render.diff.png");
    await mkdir(path.dirname(out), { recursive: true });
    await writeFile(out, PNG.sync.write(diff));
    return `${problems.join("; ")} (diff: ${out})`;
  }

  it("matches the frozen golden export", async () => {
    const doc = await loadDocumentFile(path.join(ROOT, "fixtures/render.design.json"));
    expect(await goldenMismatch(firstFrame(doc))).toBeNull();
  });

  it("fails when the letter is missing", async () => {
    const frame = firstFrame(await loadDocumentFile(path.join(ROOT, "fixtures/render.design.json")));
    const withoutLetter = { ...frame, children: frame.children.filter((node) => node.id !== "text_a") };
    expect(await goldenMismatch(withoutLetter)).toContain("letter ink is 0.00x");
  });
});

describe("8: clip:true uses valid clipPath content", () => {
  it("puts transforms on shapes, never a <g> inside clipPath, and still paints", () => {
    const doc = addNodes(createEmptyDocument({ frame: { width: 80, height: 80, fill: "#ffffff" } }), [
      {
        type: "group",
        clip: true,
        children: [
          { type: "ellipse", x: 8, y: 8, width: 64, height: 64, fill: "#000000" },
          { type: "rect", x: 0, y: 0, width: 80, height: 80, fill: "#ff0000" },
        ],
      },
    ]).document;
    const svg = documentFrameToSvg(doc);
    const blocks = clipPathBlocks(svg);
    expect(blocks.length).toBeGreaterThan(0);
    for (const block of blocks) {
      expect(block).not.toMatch(/<g[\s>]/);
      expect(block).toMatch(/<(ellipse|rect|path|circle)\b/);
    }
    const png = exportDocumentPng(doc);
    const center = pngPixel(png, 40, 40);
    expect(center.r).toBeGreaterThan(180);
    const corner = pngPixel(png, 2, 2);
    expect(corner.r).toBeGreaterThan(200);
    expect(corner.g).toBeGreaterThan(200);
    expect(corner.b).toBeGreaterThan(200);
  });
});

describe("9: outlined group with effects exports PNG", () => {
  it("does not crash when dropShadow sits on an outlined outer group", () => {
    let doc = createEmptyDocument({ frame: { width: 120, height: 120, fill: null } });
    const added = addNodes(doc, [{ type: "ellipse", x: 20, y: 16, width: 80, height: 80, fill: "#3b82f6" }]);
    const grouped = groupNodes(added.document, [added.nodes[0].id]);
    doc = updateNodes(grouped.document, [
      {
        id: grouped.group.id,
        patch: {
          outline: { stroke: "#111111", strokeWidth: 12, strokeLineJoin: "round" },
          effects: [{ type: "dropShadow", x: 0, y: 10, blur: 10, color: "#000000", opacity: 0.35 }],
        },
      },
    ]);
    expect(() => exportDocumentPng(doc)).not.toThrow();
    const png = exportDocumentPng(doc);
    expect(png.length).toBeGreaterThan(100);
    expect(pngPixel(png, 60, 56).a).toBeGreaterThan(10);
  });
});

describe("10: group outline includes clip and stroke-only geometry", () => {
  it("does not outline unclipped overflow inside a clip group", () => {
    const doc = addNodes(createEmptyDocument({ frame: { width: 80, height: 80, fill: "#ffffff" } }), [
      {
        type: "group",
        outline: { stroke: "#00ff00", strokeWidth: 10, strokeLineJoin: "round" },
        clip: true,
        children: [
          { type: "ellipse", x: 16, y: 16, width: 48, height: 48, fill: "#000000" },
          { type: "rect", x: 0, y: 0, width: 80, height: 80, fill: "#0000ff" },
        ],
      },
    ]).document;
    const png = exportDocumentPng(doc);
    const farCorner = pngPixel(png, 4, 4);
    expect(farCorner.r).toBeGreaterThan(200);
    expect(farCorner.g).toBeGreaterThan(200);
    expect(farCorner.b).toBeGreaterThan(200);
    const onRing = pngPixel(png, 16, 16);
    expect(onRing.g).toBeGreaterThan(150);
    expect(onRing.r).toBeLessThan(80);
  });

  it("includes a stroke-only path in the silhouette", () => {
    const doc = addNodes(createEmptyDocument({ frame: { width: 80, height: 80, fill: "#ffffff" } }), [
      {
        type: "group",
        outline: { stroke: "#ff0000", strokeWidth: 8, strokeLineJoin: "round" },
        children: [
          {
            type: "path",
            d: "M 10 40 L 70 40",
            fill: null,
            stroke: "#0000ff",
            strokeWidth: 6,
            strokeLineCap: "round",
          },
        ],
      },
    ]).document;
    const png = exportDocumentPng(doc);
    const near = pngPixel(png, 40, 28);
    expect(near.r).toBeGreaterThan(150);
  });
});

describe("11: group and path size from content and do not crop", () => {
  it("sizes an inline group from children instead of 120x80", () => {
    const node = createNodeFromInput({
      type: "group",
      children: [{ type: "rect", x: 10, y: 10, width: 200, height: 160, fill: "#ff0000" }],
    });
    expect(node.width).toBe(210);
    expect(node.height).toBe(170);
    expect(node.x).toBe(0);
    expect(node.y).toBe(0);
    expect(node.type).toBe("group");
    if (node.type === "group") {
      expect(node.children[0].x).toBe(10);
      expect(node.children[0].y).toBe(10);
    }
  });

  it("sizes a path from d and still paints past 120x80", () => {
    const node = createNodeFromInput({ type: "path", d: "M 0 0 H 200 V 100 H 0 Z", fill: "#ff0000" });
    expect(node.width).toBeGreaterThanOrEqual(200);
    expect(node.height).toBeGreaterThanOrEqual(100);
    const doc = addNodes(createEmptyDocument({ frame: { width: 220, height: 120, fill: "#ffffff" } }), [
      { type: "path", d: "M 0 0 H 200 V 100 H 0 Z", fill: "#ff0000" },
    ]).document;
    const png = exportDocumentPng(doc);
    const far = pngPixel(png, 180, 50);
    expect(far.r).toBeGreaterThan(180);
  });
});

describe("12: boolean keeps first operand style and z, reorder moves stack", () => {
  it("keeps the first id's fill, opacity, and stack index", () => {
    const doc = createEmptyDocument({ frame: { width: 80, height: 80, fill: "#ffffff" } });
    const added = addNodes(doc, [
      { type: "rect", x: 8, y: 8, width: 20, height: 20, fill: "#111111" },
      {
        type: "rect",
        x: 16,
        y: 16,
        width: 40,
        height: 40,
        fill: {
          type: "linear",
          angle: 0,
          stops: [
            { offset: 0, color: "#ff0000" },
            { offset: 1, color: "#0000ff" },
          ],
        },
        opacity: 0.5,
      },
      { type: "rect", x: 48, y: 8, width: 20, height: 20, fill: "#00ff00" },
    ]);
    const ids = added.nodes.map((node) => node.id);
    const result = booleanNodes(added.document, [ids[1], ids[0]], "union");
    expect(result.node.opacity).toBe(0.5);
    expect(result.node.fill).toMatchObject({ type: "linear" });
    const children = firstFrame(result.document).children;
    expect(children).toHaveLength(2);
    expect(children[0].id).toBe(result.node.id);
    expect(children[1].id).toBe(ids[2]);
  });

  it("reorders siblings forward, back, and to an index", () => {
    let doc = createEmptyDocument({ frame: { width: 40, height: 40, fill: "#ffffff" } });
    const added = addNodes(doc, [
      { type: "rect", x: 0, y: 0, width: 8, height: 8, fill: "#ff0000", name: "a" },
      { type: "rect", x: 8, y: 0, width: 8, height: 8, fill: "#00ff00", name: "b" },
      { type: "rect", x: 16, y: 0, width: 8, height: 8, fill: "#0000ff", name: "c" },
    ]);
    const ids = added.nodes.map((node) => node.id);
    doc = reorderNodes(added.document, [ids[0]], { to: "forward" });
    expect(firstFrame(doc).children.map((node) => node.name)).toEqual(["b", "a", "c"]);
    doc = reorderNodes(doc, [ids[0]], { to: "front" });
    expect(firstFrame(doc).children.map((node) => node.name)).toEqual(["b", "c", "a"]);
    doc = reorderNodes(doc, [ids[0]], { to: "back" });
    expect(firstFrame(doc).children.map((node) => node.name)).toEqual(["a", "b", "c"]);
    doc = reorderNodes(doc, [ids[2]], { to: "index", index: 1 });
    expect(firstFrame(doc).children.map((node) => node.name)).toEqual(["a", "c", "b"]);
  });
});

describe("13: outline respects holes in the union", () => {
  it("does not fill a subtracted hole with the outline color", () => {
    let doc = createEmptyDocument({ frame: { width: 80, height: 80, fill: "#ffffff" } });
    const added = addNodes(doc, [
      { type: "ellipse", x: 8, y: 8, width: 64, height: 64, fill: "#0000ff" },
      { type: "ellipse", x: 28, y: 28, width: 24, height: 24, fill: "#00ff00" },
    ]);
    const subtracted = booleanNodes(
      added.document,
      added.nodes.map((node) => node.id),
      "subtract",
    );
    const grouped = groupNodes(subtracted.document, [subtracted.node.id]);
    doc = updateNodes(grouped.document, [
      { id: grouped.group.id, patch: { outline: { stroke: "#ff0000", strokeWidth: 8, strokeLineJoin: "round" } } },
    ]);
    const png = exportDocumentPng(doc);
    const hole = pngPixel(png, 40, 40);
    expect(hole.r).toBeGreaterThan(200);
    expect(hole.g).toBeGreaterThan(200);
    expect(hole.b).toBeGreaterThan(200);
    const ring = pngPixel(png, 40, 32);
    expect(ring.r).toBeGreaterThan(150);
  });
});

describe("14: outline.detail strokes inner seams", () => {
  it("emits extra child strokes when detail is true", () => {
    let doc = createEmptyDocument({ frame: { width: 80, height: 80, fill: "#ffffff" } });
    const added = addNodes(doc, [
      { type: "rect", x: 10, y: 20, width: 30, height: 30, fill: "#3366ff" },
      { type: "rect", x: 30, y: 20, width: 30, height: 30, fill: "#3366ff" },
    ]);
    const grouped = groupNodes(added.document, added.nodes.map((node) => node.id));
    doc = updateNodes(grouped.document, [
      {
        id: grouped.group.id,
        patch: { outline: { stroke: "#111111", strokeWidth: 6, strokeLineJoin: "round", detail: true } },
      },
    ]);
    const svg = documentFrameToSvg(doc);
    expect(svg).toContain("stroke-width=\"2\"");
  });
});
