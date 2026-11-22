import { readFile } from "node:fs/promises";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { XMLParser } from "fast-xml-parser";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MCP, ROOT, pngPixel, readPngSize, tempFile, TINY_RED_PNG } from "./helpers.js";

type ToolResult = {
  content?: Array<{ type: string; text?: string }>;
  isError?: boolean;
};

function textOf(result: ToolResult): string {
  const item = result.content?.find((entry) => entry.type === "text");
  if (!item?.text) throw new Error("MCP result had no text");
  return item.text;
}

function parseTool<T>(result: unknown): T {
  const typed = result as ToolResult;
  if (typed.isError) throw new Error(textOf(typed));
  return JSON.parse(textOf(typed)) as T;
}

describe("MCP server", () => {
  let client: Client;
  let transport: StdioClientTransport;

  beforeAll(async () => {
    transport = new StdioClientTransport({
      command: "npx",
      args: ["tsx", MCP],
      cwd: ROOT,
      stderr: "pipe",
    });
    client = new Client({ name: "local-design-test", version: "0.0.0" });
    await client.connect(transport);
  });

  afterAll(async () => {
    await client.close();
  });

  it("creates a document, adds nodes, and exports PNG/SVG", async () => {
    const file = await tempFile("mcp.design.json");
    parseTool(
      await client.callTool({
        name: "create_document",
        arguments: { path: file, name: "MCP文書" },
      }),
    );

    const opened = parseTool<{ pages: Array<{ frames: Array<{ id: string; width: number; height: number }> }> }>(
      await client.callTool({ name: "open_document", arguments: { path: file } }),
    );
    const frame = opened.pages[0].frames[0];

    parseTool(
      await client.callTool({
        name: "add_nodes",
        arguments: {
          path: file,
          nodes: [
            { type: "rect", x: 12, y: 12, width: 48, height: 24, fill: "#ff0000", name: "矩形" },
            { type: "ellipse", x: 80, y: 12, width: 32, height: 32, fill: "#0000ff", name: "楕円" },
            { type: "path", x: 12, y: 50, width: 40, height: 20, d: "M 0 0 C 10 20 30 20 40 0", stroke: "#008800" },
            { type: "text", x: 12, y: 80, content: "MCP", fill: "#222222" },
          ],
        },
      }),
    );

    const nodes = parseTool<Array<{ id: string; type: string }>>(
      await client.callTool({ name: "list_nodes", arguments: { path: file, frameId: frame.id } }),
    );
    expect(nodes.map((node) => node.type).sort()).toEqual(["ellipse", "path", "rect", "text"]);

    const rect = nodes.find((node) => node.type === "rect");
    if (!rect) throw new Error("rect missing");
    const fetched = parseTool<{ type: string }>(
      await client.callTool({ name: "get_node", arguments: { path: file, nodeId: rect.id } }),
    );
    expect(fetched.type).toBe("rect");

    await client.callTool({
      name: "update_nodes",
      arguments: { path: file, updates: [{ id: rect.id, patch: { fill: "#00aa00" } }] },
    });

    const png1 = path.join(path.dirname(file), "mcp-1.png");
    const png2 = path.join(path.dirname(file), "mcp-2.png");
    const svgPath = path.join(path.dirname(file), "mcp.svg");

    const export1 = parseTool<{ width: number; height: number }>(
      await client.callTool({
        name: "export_png",
        arguments: { path: file, outPath: png1, scale: 1, frameId: frame.id },
      }),
    );
    const export2 = parseTool<{ width: number; height: number }>(
      await client.callTool({
        name: "export_png",
        arguments: { path: file, outPath: png2, scale: 2, frameId: frame.id },
      }),
    );
    await client.callTool({
      name: "export_svg",
      arguments: { path: file, outPath: svgPath, frameId: frame.id },
    });

    const png1buf = await readFile(png1);
    const png2buf = await readFile(png2);
    expect(readPngSize(png1buf)).toEqual({ width: frame.width, height: frame.height });
    expect(readPngSize(png2buf)).toEqual({ width: frame.width * 2, height: frame.height * 2 });
    expect(export1.width).toBe(frame.width);
    expect(export2.width).toBe(frame.width * 2);

    const svg = await readFile(svgPath, "utf8");
    const parsed = new XMLParser({ ignoreAttributes: false }).parse(svg);
    expect(parsed.svg).toBeTruthy();
    expect(svg).toMatch(/<rect\b/);
    expect(svg).toMatch(/<ellipse\b/);
    expect(svg).toMatch(/<path\b/);
    expect(svg).toMatch(/<text\b/);
    expect(svg).toContain("MCP");

    await client.callTool({ name: "delete_nodes", arguments: { path: file, ids: [rect.id] } });
    const after = parseTool<Array<{ id: string }>>(
      await client.callTool({ name: "list_nodes", arguments: { path: file } }),
    );
    expect(after.some((node) => node.id === rect.id)).toBe(false);
  });

  it("groups and ungroups, adds line/image, and exports transparent selection", async () => {
    const file = await tempFile("mcp-more.design.json");
    parseTool(await client.callTool({ name: "create_document", arguments: { path: file, name: "MCP追加" } }));
    const opened = parseTool<{ pages: Array<{ frames: Array<{ id: string }> }> }>(
      await client.callTool({ name: "open_document", arguments: { path: file } }),
    );
    const frame = opened.pages[0].frames[0];

    parseTool(
      await client.callTool({
        name: "add_nodes",
        arguments: {
          path: file,
          nodes: [
            { type: "line", x: 10, y: 10, width: 40, height: 16, x1: 40, y1: 0, x2: 0, y2: 16, stroke: "#111111" },
            { type: "image", x: 60, y: 10, width: 16, height: 16, src: TINY_RED_PNG },
            { type: "rect", x: 90, y: 10, width: 18, height: 18, fill: "#ff0000" },
            { type: "rect", x: 120, y: 10, width: 18, height: 18, fill: "#0000ff" },
          ],
        },
      }),
    );

    const nodes = parseTool<Array<{ id: string; type: string }>>(
      await client.callTool({ name: "list_nodes", arguments: { path: file } }),
    );
    expect(nodes.map((node) => node.type).sort()).toEqual(["image", "line", "rect", "rect"]);
    const rects = nodes.filter((node) => node.type === "rect");
    const grouped = parseTool<{ id: string; type: string }>(
      await client.callTool({ name: "group_nodes", arguments: { path: file, ids: rects.map((node) => node.id) } }),
    );
    expect(grouped.type).toBe("group");
    parseTool(await client.callTool({ name: "ungroup_node", arguments: { path: file, groupId: grouped.id } }));

    const missingSrc = (await client.callTool({
      name: "add_nodes",
      arguments: { path: file, nodes: [{ type: "image" }] },
    })) as ToolResult;
    expect(missingSrc.isError).toBe(true);
    expect(textOf(missingSrc)).toMatch(/src/);

    const addedFrame = parseTool<{ id: string; name: string }>(
      await client.callTool({ name: "add_frame", arguments: { path: file, name: "フレーム 2" } }),
    );
    expect(addedFrame.name).toBe("フレーム 2");

    const transparentPng = path.join(path.dirname(file), "mcp-transparent.png");
    parseTool(
      await client.callTool({
        name: "export_png",
        arguments: { path: file, outPath: transparentPng, transparent: true, frameId: frame.id },
      }),
    );
    expect(pngPixel(await readFile(transparentPng), 0, 0).a).toBe(0);

    const selectionSvg = path.join(path.dirname(file), "mcp-selection.svg");
    const lineId = nodes.find((node) => node.type === "line")!.id;
    parseTool(
      await client.callTool({
        name: "export_svg",
        arguments: { path: file, outPath: selectionSvg, frameId: frame.id, nodeIds: [lineId], transparent: true },
      }),
    );
    const svg = await readFile(selectionSvg, "utf8");
    expect(svg).toContain("<line");
    expect(svg).not.toContain("<image");
  });
});
