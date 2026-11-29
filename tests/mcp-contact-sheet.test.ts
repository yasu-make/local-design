import { readFile } from "node:fs/promises";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addFrame, addNodes, createEmptyDocument } from "../src/core/document.js";
import { saveDocumentFile } from "../src/core/io.js";
import type { DesignDocument } from "../src/core/types.js";
import { MCP, ROOT, pngPixel, readPngSize, tempDir } from "./helpers.js";

type Content = { type: string; text?: string; data?: string; mimeType?: string };
type ToolResult = { content: Content[]; isError?: boolean };

function twelveFrames(): DesignDocument {
  let doc = createEmptyDocument({ frame: { name: "F1", width: 320, height: 180, fill: "#ffffff" } });
  for (let i = 2; i <= 12; i += 1) doc = addFrame(doc, { name: `F${i}`, width: 320, height: 180, fill: "#ffffff" }).document;
  doc.pages[0].frames.forEach((frame, index) => {
    // Odd frames put the rect on the left edge.
    const x = index % 2 === 0 ? 0 : 110;
    doc = addNodes(doc, [{ type: "rect", x, y: 40, width: 100, height: 100, fill: "#3366ff" }], frame.id).document;
  });
  return doc;
}

function image(result: ToolResult): Buffer {
  const block = result.content.find((item) => item.type === "image");
  expect(block?.mimeType).toBe("image/png");
  return Buffer.from(block!.data!, "base64");
}

describe("MCP contact_sheet and export_png preview", () => {
  let client: Client;

  beforeAll(async () => {
    const transport = new StdioClientTransport({ command: "npx", args: ["tsx", MCP], cwd: ROOT, stderr: "pipe" });
    client = new Client({ name: "local-design-test", version: "0.0.0" });
    await client.connect(transport);
  });

  afterAll(async () => {
    await client.close();
  });

  it("contact_sheet returns one image and warnings per frame", async () => {
    const dir = await tempDir();
    const file = path.join(dir, "icons.design.json");
    const doc = twelveFrames();
    await saveDocumentFile(file, doc);
    const out = path.join(dir, "sheet.png");
    const result = (await client.callTool({
      name: "contact_sheet",
      arguments: { path: file, outPath: out },
    })) as ToolResult;
    expect(result.isError).toBeFalsy();
    const png = image(result);
    const summary = JSON.parse(result.content.find((item) => item.type === "text")!.text!) as {
      width: number;
      height: number;
      outPath: string;
      items: Array<{ file: string; frameId: string; name: string; warnings: Array<{ code: string }> }>;
    };
    expect(readPngSize(png)).toEqual({ width: summary.width, height: summary.height });
    expect(summary.width).toBe(24 * 2 + 6 * 160 + 5 * 24);
    expect(summary.items.map((item) => item.frameId)).toEqual(doc.pages[0].frames.map((frame) => frame.id));
    summary.items.forEach((item, index) => {
      expect(path.basename(item.file)).toBe("icons.design.json");
      expect(item.warnings.some((warning) => warning.code === "near_edge")).toBe(index % 2 === 0);
    });
    expect(await readFile(summary.outPath)).toEqual(png);
  });

  it("contact_sheet rejects unknown keys", async () => {
    const result = (await client.callTool({
      name: "contact_sheet",
      arguments: { path: "x.design.json", cellsize: "64w" },
    })) as ToolResult;
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toMatch(/cellsize/);
  });

  it("export_png returns the path JSON first and a small preview image", async () => {
    const dir = await tempDir();
    const file = path.join(dir, "big.design.json");
    let doc = createEmptyDocument({ frame: { width: 1024, height: 512, fill: null } });
    doc = addNodes(doc, [{ type: "rect", x: 512, y: 0, width: 512, height: 512, fill: "#ff0000" }]).document;
    await saveDocumentFile(file, doc);
    const out = path.join(dir, "big.png");
    const result = (await client.callTool({
      name: "export_png",
      arguments: { path: file, outPath: out, transparent: true },
    })) as ToolResult;
    expect(result.isError).toBeFalsy();
    expect(result.content[0].type).toBe("text");
    const summary = JSON.parse(result.content[0].text!) as { outPath: string; width: number; height: number };
    expect(summary).toMatchObject({ width: 1024, height: 512 });
    expect(readPngSize(await readFile(summary.outPath))).toEqual({ width: 1024, height: 512 });
    const preview = image(result);
    expect(readPngSize(preview)).toEqual({ width: 256, height: 128 });
    expect(pngPixel(preview, 10, 64).a).toBe(0);
    expect(pngPixel(preview, 200, 64)).toMatchObject({ r: 255, g: 0, b: 0, a: 255 });

    const small = (await client.callTool({
      name: "export_png",
      arguments: { path: file, outPath: path.join(dir, "small.png"), size: "64w" },
    })) as ToolResult;
    expect(readPngSize(image(small))).toEqual({ width: 64, height: 32 });
  });
});
