import { existsSync } from "node:fs";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { PNG } from "pngjs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { alignNodes, distributeNodes } from "../src/core/align.js";
import { addNodes, createEmptyDocument, findNode, firstFrame } from "../src/core/document.js";
import { saveDocumentFile } from "../src/core/io.js";
import { exportPngOp, exportReviewOp } from "../src/core/ops.js";
import { lowContrastWarnings, textOverflowWarnings } from "../src/core/text-warnings.js";
import { measureFrameTexts } from "../src/core/text-measure.js";
import { drawnBoxInParent } from "../src/core/transform.js";
import type { AddNodeInput, DesignDocument, DesignNode } from "../src/core/types.js";
import { MCP, ROOT, tempDir } from "./helpers.js";

function docWith(nodes: AddNodeInput[], fill: string | null = "#ffffff"): { doc: DesignDocument; ids: string[] } {
  const { document, nodes: created } = addNodes(createEmptyDocument({ frame: { width: 1000, height: 500, fill } }), nodes);
  return { doc: document, ids: created.map((node) => node.id) };
}

function box(doc: DesignDocument, id: string) {
  return drawnBoxInParent(findNode(doc, id) as DesignNode)!;
}

describe("align_nodes", () => {
  it("aligns one node to the frame by its drawn box", () => {
    const { doc, ids } = docWith([{ type: "rect", x: 10, y: 20, width: 100, height: 50, rotation: 90 }]);
    const centered = alignNodes(doc, ids, "center");
    const b = box(centered, ids[0]);
    expect((b.minX + b.maxX) / 2).toBeCloseTo(500, 5);
    const right = alignNodes(doc, ids, "right");
    expect(box(right, ids[0]).maxX).toBeCloseTo(1000, 5);
    const bottom = alignNodes(doc, ids, "bottom");
    expect(box(bottom, ids[0]).maxY).toBeCloseTo(500, 5);
  });

  it("aligns several nodes to the selection, text by glyphs", () => {
    const { doc, ids } = docWith([
      { type: "rect", x: 100, y: 10, width: 300, height: 40 },
      { type: "text", content: "HI", fontSize: 80, x: 600, y: 200 },
    ]);
    measureFrameTexts(firstFrame(doc));
    const left = alignNodes(doc, ids, "left");
    expect(box(left, ids[1]).minX).toBeCloseTo(100, 1);
    const middle = alignNodes(doc, ids, "middle", "parent");
    for (const id of ids) {
      const b = box(middle, id);
      expect((b.minY + b.maxY) / 2).toBeCloseTo(250, 1);
    }
  });

  it("aligns within a group to the group box", () => {
    const { doc } = docWith([
      {
        type: "group",
        x: 100,
        y: 100,
        children: [
          { type: "rect", x: 0, y: 0, width: 400, height: 100 },
          { type: "rect", x: 0, y: 0, width: 50, height: 50, name: "dot" },
        ],
      },
    ]);
    const group = firstFrame(doc).children[0];
    const dot = group.type === "group" ? group.children[1] : null;
    const next = alignNodes(doc, [dot!.id], "right");
    expect(box(next, dot!.id).maxX).toBeCloseTo(400, 5);
  });

  it("rejects nodes with different parents", () => {
    const { doc, ids } = docWith([{ type: "rect" }, { type: "group", children: [{ type: "rect" }] }]);
    const group = firstFrame(doc).children[1];
    const child = group.type === "group" ? group.children[0].id : "";
    expect(() => alignNodes(doc, [ids[0], child], "left")).toThrow(/same parent/);
  });
});

describe("distribute_nodes", () => {
  it("evens the gaps and keeps the outer nodes", () => {
    const { doc, ids } = docWith([
      { type: "rect", x: 0, y: 0, width: 100, height: 50 },
      { type: "rect", x: 130, y: 0, width: 200, height: 50 },
      { type: "rect", x: 800, y: 0, width: 100, height: 50 },
    ]);
    const next = distributeNodes(doc, ids, "horizontal");
    const [a, b, c] = ids.map((id) => box(next, id));
    expect(a.minX).toBe(0);
    expect(c.maxX).toBe(900);
    expect(b.minX - a.maxX).toBeCloseTo(c.minX - b.maxX, 5);
  });

  it("packs with a fixed gap", () => {
    const { doc, ids } = docWith([
      { type: "rect", x: 0, y: 300, width: 40, height: 40 },
      { type: "rect", x: 0, y: 10, width: 40, height: 60 },
    ]);
    const next = distributeNodes(doc, ids, "vertical", 20);
    expect(box(next, ids[1]).minY).toBe(10);
    expect(box(next, ids[0]).minY).toBe(90);
  });
});

describe("text warnings", () => {
  it("text_overflow reports how far text crosses the frame edge, stroke included", () => {
    const { doc, ids } = docWith([
      { type: "text", content: "OVERFLOWING", fontSize: 120, fontWeight: 900, x: 700, y: 20, stroke: "#000000", strokeWidth: 20 },
      { type: "text", content: "fine", fontSize: 40, x: 50, y: 300 },
    ]);
    const frame = firstFrame(doc);
    measureFrameTexts(frame);
    const warnings = textOverflowWarnings(frame);
    expect(warnings).toHaveLength(1);
    const warning = warnings[0];
    expect(warning.code).toBe("text_overflow");
    if (warning.code !== "text_overflow") return;
    expect(warning.id).toBe(ids[0]);
    expect(warning.overflow.right).toBeGreaterThan(100);
    expect(warning.overflow.left).toBe(0);
  });

  it("low_contrast flags light text on a light background", () => {
    const { doc, ids } = docWith([
      { type: "rect", width: 1000, height: 500, fill: "#fff6c8" },
      { type: "text", content: "PALE", fontSize: 100, fill: "#ffe680", x: 50, y: 50 },
      { type: "text", content: "OUTLINED", fontSize: 100, fill: "#ffe680", stroke: "#1b1033", strokeWidth: 12, x: 50, y: 250 },
    ]);
    const frame = firstFrame(doc);
    measureFrameTexts(frame);
    const warnings = lowContrastWarnings(frame);
    expect(warnings.map((w) => (w.code === "low_contrast" ? w.id : ""))).toEqual([ids[1]]);
    const w = warnings[0];
    if (w.code !== "low_contrast") throw new Error("expected low_contrast");
    expect(w.ratio).toBeLessThan(1.5);
    expect(w.background).toBe("#fff6c8");
  });

  it("samples what is behind the text, not the frame fill", () => {
    const { doc } = docWith(
      [
        { type: "rect", width: 1000, height: 500, fill: "#101010" },
        { type: "text", content: "WHITE", fontSize: 100, fill: "#ffffff", x: 50, y: 50 },
      ],
      "#ffffff",
    );
    const frame = firstFrame(doc);
    measureFrameTexts(frame);
    expect(lowContrastWarnings(frame)).toEqual([]);
  });

  it("export_png returns the new warnings", async () => {
    const dir = await tempDir();
    const file = path.join(dir, "w.design.json");
    await saveDocumentFile(file, docWith([{ type: "text", content: "GHOST", fontSize: 90, fill: "#f4f4f4", x: 50, y: 50 }]).doc);
    const result = await exportPngOp(file, path.join(dir, "w.png"));
    expect(result.warnings.some((w) => w.code === "low_contrast")).toBe(true);
  });
});

describe("export_review", () => {
  it("lays out sizes side by side plus grayscale and writes the sheet", async () => {
    const dir = await tempDir();
    const file = path.join(dir, "r.design.json");
    const doc = createEmptyDocument({ frame: { width: 1920, height: 1080, fill: "#ff0000" } });
    await saveDocumentFile(file, doc);
    const out = path.join(dir, "review.png");
    const result = await exportReviewOp(file, { sizes: ["320w", "160w"], outPath: out });
    expect(result.items.map((item) => item.label)).toEqual(["320w · 320×180", "160w · 160×90", "160w gray"]);
    expect(existsSync(out)).toBe(true);
    const png = PNG.sync.read(result.png);
    expect(png.width).toBe(result.width);
    expect(result.width).toBe(24 + 320 + 24 + 160 + 24 + 160 + 24);
    // gray copy: last tile center is gray, not red
    const x = result.width - 24 - 80;
    const y = result.height - 24 - 45;
    const i = (y * png.width + x) * 4;
    expect(Math.abs(png.data[i] - png.data[i + 1])).toBeLessThan(4);
    const xr = 24 + 160;
    const ir = (y * png.width + xr) * 4;
    expect(png.data[ir]).toBeGreaterThan(200);
    expect(png.data[ir + 1]).toBeLessThan(40);
  });
});

describe("MCP layout tools", () => {
  let client: Client;
  beforeAll(async () => {
    const transport = new StdioClientTransport({ command: "npx", args: ["tsx", MCP], cwd: ROOT, stderr: "pipe" });
    client = new Client({ name: "local-design-test", version: "0.0.0" });
    await client.connect(transport);
  });
  afterAll(async () => {
    await client.close();
  });

  it("align_nodes, distribute_nodes, and export_review (image content)", async () => {
    const dir = await tempDir();
    const file = path.join(dir, "m.design.json");
    const { doc, ids } = docWith([
      { type: "rect", x: 0, y: 0, width: 50, height: 50 },
      { type: "rect", x: 100, y: 0, width: 50, height: 50 },
      { type: "rect", x: 500, y: 0, width: 50, height: 50 },
    ]);
    await saveDocumentFile(file, doc);
    const aligned = (await client.callTool({ name: "align_nodes", arguments: { path: file, ids, align: "middle", relativeTo: "parent" } })) as {
      isError?: boolean;
    };
    expect(aligned.isError).toBeFalsy();
    const distributed = (await client.callTool({ name: "distribute_nodes", arguments: { path: file, ids, axis: "horizontal" } })) as {
      isError?: boolean;
    };
    expect(distributed.isError).toBeFalsy();
    const review = (await client.callTool({ name: "export_review", arguments: { path: file, sizes: ["200w"] } })) as {
      content: Array<{ type: string; data?: string; mimeType?: string; text?: string }>;
    };
    const image = review.content.find((item) => item.type === "image");
    expect(image?.mimeType).toBe("image/png");
    expect(Buffer.from(image!.data!, "base64").subarray(1, 4).toString()).toBe("PNG");
    const summary = JSON.parse(review.content.find((item) => item.type === "text")!.text!);
    expect(summary.items).toHaveLength(2);
  });
});
