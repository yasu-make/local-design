import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { XMLParser } from "fast-xml-parser";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { colorAdjustSchema, effectSchema, outlineSchema, paintSchema } from "../src/core/schema.js";
import { MCP, ROOT, pngDarkBands, pngPixel, readPngSize, tempFile, TINY_RED_PNG } from "./helpers.js";

type ToolResult = {
  content?: Array<{ type: string; text?: string }>;
  isError?: boolean;
};

function textOf(result: ToolResult): string {
  const item = result.content?.find((entry) => entry.type === "text");
  if (!item?.text) throw new Error("MCP result had no text");
  return item.text;
}

/** Replaces `$ref`s into `definitions` with the definition (recursive `__schema` refs stay) and unwraps single-item allOf. */
function inlineRefs(value: unknown, definitions: Record<string, unknown>): unknown {
  if (Array.isArray(value)) return value.map((item) => inlineRefs(item, definitions));
  if (!value || typeof value !== "object") return value;
  const record = value as Record<string, unknown>;
  const ref = typeof record.$ref === "string" ? /^#\/definitions\/(.+)$/.exec(record.$ref)?.[1] : undefined;
  if (ref && !ref.startsWith("__schema")) {
    if (!(ref in definitions)) throw new Error(`dangling $ref ${record.$ref}`);
    return inlineRefs(definitions[ref], definitions);
  }
  const keys = Object.keys(record);
  if (keys.length === 1 && Array.isArray(record.allOf) && record.allOf.length === 1) return inlineRefs(record.allOf[0], definitions);
  const out: Record<string, unknown> = {};
  for (const key of keys) {
    if (key === "definitions" || key === "$schema") continue;
    out[key] = inlineRefs(record[key], definitions);
  }
  return out;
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
        arguments: { path: file, name: "MCP document" },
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
            { type: "rect", x: 12, y: 12, width: 48, height: 24, fill: "#ff0000", name: "Rect" },
            { type: "ellipse", x: 80, y: 12, width: 32, height: 32, fill: "#0000ff", name: "Ellipse" },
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
      await client.callTool({ name: "get_node", arguments: { path: file, id: rect.id } }),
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
        arguments: { path: file, outPath: png1, size: "1x", frameId: frame.id },
      }),
    );
    const export2 = parseTool<{ width: number; height: number }>(
      await client.callTool({
        name: "export_png",
        arguments: { path: file, outPath: png2, size: "2x", frameId: frame.id },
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
    parseTool(await client.callTool({ name: "create_document", arguments: { path: file, name: "MCP extra" } }));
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
    const grouped = parseTool<{ ids: Array<{ id: string }>; nodes: Array<{ type: string; id: string }> }>(
      await client.callTool({
        name: "group_nodes",
        arguments: { path: file, ids: rects.map((node) => node.id), return: "full" },
      }),
    );
    expect(grouped.nodes[0].type).toBe("group");
    parseTool(await client.callTool({ name: "ungroup_node", arguments: { path: file, id: grouped.nodes[0].id } }));

    const missingSrc = (await client.callTool({
      name: "add_nodes",
      arguments: { path: file, nodes: [{ type: "image" }] },
    })) as ToolResult;
    expect(missingSrc.isError).toBe(true);
    expect(textOf(missingSrc)).toMatch(/src/);

    const addedFrame = parseTool<{ id: string; name: string }>(
      await client.callTool({ name: "add_frame", arguments: { path: file, name: "Frame 2" } }),
    );
    expect(addedFrame.name).toBe("Frame 2");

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
        arguments: { path: file, outPath: selectionSvg, frameId: frame.id, ids: [lineId], transparent: true },
      }),
    );
    const svg = await readFile(selectionSvg, "utf8");
    expect(svg).toContain("<line");
    expect(svg).not.toContain("<image");
  });

  it("builds a 512 glossy gem with gradient, outline, glow, boolean, and batch export", async () => {
    const file = await tempFile("gem.design.json");
    parseTool(
      await client.callTool({
        name: "create_document",
        arguments: {
          path: file,
          name: "Gem",
          frame: { name: "Gem", width: 512, height: 512, fill: null },
        },
      }),
    );
    const opened = parseTool<{ pages: Array<{ frames: Array<{ id: string; width: number; height: number; fill: string | null }> }> }>(
      await client.callTool({ name: "open_document", arguments: { path: file } }),
    );
    const frame = opened.pages[0].frames[0];
    expect(frame.width).toBe(512);
    expect(frame.height).toBe(512);
    expect(frame.fill).toBeNull();

    const created = parseTool<{ ids: Array<{ id: string }> }>(
      await client.callTool({
        name: "add_nodes",
        arguments: {
          path: file,
          nodes: [
            {
              type: "ellipse",
              name: "gem-body",
              x: 96,
              y: 64,
              width: 320,
              height: 384,
              fill: "#2f9e44",
            },
            {
              type: "ellipse",
              name: "gem-cut",
              x: 160,
              y: 40,
              width: 192,
              height: 192,
              fill: "#2f9e44",
            },
          ],
        },
      }),
    );
    const unioned = parseTool<{ ids: Array<{ id: string }>; nodes: Array<{ id: string; type: string; d: string }> }>(
      await client.callTool({
        name: "boolean_op",
        arguments: { path: file, ids: created.ids.map((node) => node.id), op: "union", return: "full" },
      }),
    );
    expect(unioned.nodes[0].type).toBe("path");

    parseTool(
      await client.callTool({
        name: "update_nodes",
        arguments: {
          path: file,
          updates: [
            {
              id: unioned.nodes[0].id,
              patch: {
                fill: {
                  type: "radial",
                  cx: 0.38,
                  cy: 0.28,
                  r: 0.72,
                  stops: [
                    { offset: 0, color: "#b8f3ff" },
                    { offset: 0.45, color: "#3d8bfd" },
                    { offset: 1, color: "#143a9a" },
                  ],
                },
                stroke: null,
              },
            },
          ],
        },
      }),
    );

    const grouped = parseTool<{ ids: Array<{ id: string }> }>(
      await client.callTool({ name: "group_nodes", arguments: { path: file, ids: [unioned.nodes[0].id] } }),
    );
    parseTool(
      await client.callTool({
        name: "update_nodes",
        arguments: {
          path: file,
          updates: [
            {
              id: grouped.ids[0].id,
              patch: {
                outline: { stroke: "#1a1a1a", strokeWidth: 18, strokeLineJoin: "round" },
                effects: [{ type: "outerGlow", blur: 14, spread: 2, color: "#7ad7ff", opacity: 0.9 }],
              },
            },
          ],
        },
      }),
    );
    parseTool(
      await client.callTool({
        name: "add_nodes",
        arguments: {
          path: file,
          parentId: grouped.ids[0].id,
          nodes: [
            {
              type: "group",
              x: 40,
              y: 36,
              width: 160,
              height: 90,
              clip: true,
              children: [
                { type: "ellipse", x: 0, y: 0, width: 160, height: 90, fill: "#ffffff" },
                {
                  type: "ellipse",
                  x: 0,
                  y: 0,
                  width: 160,
                  height: 90,
                  fill: {
                    type: "linear",
                    angle: 90,
                    stops: [
                      { offset: 0, color: "#ffffffcc" },
                      { offset: 1, color: "#ffffff00" },
                    ],
                  },
                },
              ],
            },
          ],
        },
      }),
    );

    const outDir = path.join(path.dirname(file), "export");
    const batch = parseTool<{ files: Array<{ outPath: string; scale: number; format: string }> }>(
      await client.callTool({
        name: "export_all",
        arguments: {
          path: file,
          outDir,
          formats: ["png", "svg"],
          sizes: ["1x", "2x"],
          transparent: true,
          pattern: "{name}@{size}.{ext}",
        },
      }),
    );
    const names = batch.files.map((item) => path.basename(item.outPath)).sort();
    expect(names).toEqual(["Gem@1x.png", "Gem@1x.svg", "Gem@2x.png"].sort());
    const png1 = await readFile(path.join(outDir, "Gem@1x.png"));
    const png2 = await readFile(path.join(outDir, "Gem@2x.png"));
    expect(readPngSize(png1)).toEqual({ width: 512, height: 512 });
    expect(readPngSize(png2)).toEqual({ width: 1024, height: 1024 });
    const svg = await readFile(path.join(outDir, "Gem@1x.svg"), "utf8");
    expect(svg).toMatch(/linearGradient|radialGradient/);
    expect(svg).toContain("<filter");
    expect(svg).toMatch(/clipPath|clip-path|mask/);
    const clipBlocks = svg.match(/<clipPath\b[\s\S]*?<\/clipPath>/g) ?? [];
    expect(clipBlocks.length).toBeGreaterThan(0);
    for (const block of clipBlocks) {
      expect(block).not.toMatch(/<g[\s>]/);
    }
    const gemPixel = pngPixel(png1, 256, 220);
    expect(gemPixel.a).toBeGreaterThan(20);
  });

  it("warns in export_png when a fontFamily is not found", async () => {
    const file = await tempFile("mcp-font.design.json");
    parseTool(await client.callTool({ name: "create_document", arguments: { path: file, name: "Font" } }));
    const added = parseTool<{ ids: Array<{ id: string }> }>(
      await client.callTool({
        name: "add_nodes",
        arguments: { path: file, nodes: [{ type: "text", content: "GO", fontFamily: "No Such Font", x: 200, y: 200 }] },
      }),
    );
    const result = parseTool<{ warnings: Array<{ code: string; id?: string; message?: string }> }>(
      await client.callTool({ name: "export_png", arguments: { path: file, outPath: path.join(path.dirname(file), "font.png") } }),
    );
    expect(result.warnings).toContainEqual(
      expect.objectContaining({ code: "font_missing", id: added.ids[0].id, fontFamily: "No Such Font", message: expect.stringContaining("Inter") }),
    );
  });

  it("exports Figma-style sizes and rejects invalid specs", async () => {
    const file = await tempFile("mcp-size.design.json");
    parseTool(
      await client.callTool({
        name: "create_document",
        arguments: { path: file, name: "Size", frame: { name: "coin", width: 128, height: 96, fill: "#ffffff" } },
      }),
    );
    const w = parseTool<{ width: number; height: number; scale: number; size: string }>(
      await client.callTool({
        name: "export_png",
        arguments: { path: file, outPath: path.join(path.dirname(file), "w.png"), size: "64w" },
      }),
    );
    expect(w).toMatchObject({ width: 64, height: 48, scale: 0.5, size: "64w" });
    expect(readPngSize(await readFile(path.join(path.dirname(file), "w.png")))).toEqual({ width: 64, height: 48 });

    const h = parseTool<{ width: number; height: number; size: string }>(
      await client.callTool({
        name: "export_png",
        arguments: { path: file, outPath: path.join(path.dirname(file), "h.png"), size: "128h" },
      }),
    );
    expect(h).toMatchObject({ width: 171, height: 128, size: "128h" });
    expect(readPngSize(await readFile(path.join(path.dirname(file), "h.png")))).toEqual({ width: 171, height: 128 });

    const x2 = parseTool<{ width: number; height: number; size: string }>(
      await client.callTool({
        name: "export_png",
        arguments: { path: file, outPath: path.join(path.dirname(file), "x2.png"), size: "2x" },
      }),
    );
    expect(x2).toMatchObject({ width: 256, height: 192, scale: 2, size: "2x" });

    const bad = (await client.callTool({
      name: "export_png",
      arguments: { path: file, outPath: path.join(path.dirname(file), "bad.png"), size: "64" },
    })) as ToolResult;
    expect(bad.isError).toBe(true);
    expect(textOf(bad)).toMatch(/Invalid export size/);
  });

  it("vectorizes an image node into a group of paths", async () => {
    const file = await tempFile("mcp-vectorize.design.json");
    parseTool(
      await client.callTool({
        name: "create_document",
        arguments: { path: file, name: "V", frame: { width: 16, height: 16, fill: null } },
      }),
    );
    const created = parseTool<{ ids: Array<{ id: string }> }>(
      await client.callTool({
        name: "add_nodes",
        arguments: {
          path: file,
          nodes: [{ type: "image", src: TINY_RED_PNG, x: 0, y: 0, width: 8, height: 8 }],
        },
      }),
    );
    const tools = await client.listTools();
    const vectorize = tools.tools.find((tool) => tool.name === "vectorize_image");
    expect(vectorize?.description).toMatch(/path layers/i);
    const result = parseTool<{ ids: Array<{ id: string }> }>(
      await client.callTool({
        name: "vectorize_image",
        arguments: { path: file, id: created.ids[0].id, colors: 2, detail: 8 },
      }),
    );
    expect(result.ids[0].id).toMatch(/^group_/);
    const group = parseTool<{ type: string; children: Array<{ type: string }> }>(
      await client.callTool({ name: "get_node", arguments: { path: file, id: result.ids[0].id } }),
    );
    expect(group.type).toBe("group");
    expect(group.children.length).toBeGreaterThanOrEqual(1);
    expect(group.children.every((child) => child.type === "path")).toBe(true);
  });

  it("reorders z-index and keeps boolean style from the first operand", async () => {
    const file = await tempFile("mcp-reorder.design.json");
    parseTool(
      await client.callTool({
        name: "create_document",
        arguments: { path: file, name: "Z", frame: { width: 80, height: 80, fill: "#ffffff" } },
      }),
    );
    const created = parseTool<{ ids: Array<{ id: string }> }>(
      await client.callTool({
        name: "add_nodes",
        arguments: {
          path: file,
          nodes: [
            { type: "rect", name: "a", x: 0, y: 0, width: 20, height: 20, fill: "#ff0000" },
            { type: "rect", name: "b", x: 8, y: 8, width: 20, height: 20, fill: "#00ff00", opacity: 0.4 },
          ],
        },
      }),
    );
    parseTool(
      await client.callTool({
        name: "reorder_nodes",
        arguments: { path: file, ids: [created.ids[0].id], to: "front" },
      }),
    );
    const after = parseTool<Array<{ id: string; name: string }>>(
      await client.callTool({ name: "list_nodes", arguments: { path: file } }),
    );
    expect(after.map((node) => node.name)).toEqual(["b", "a"]);

    const unioned = parseTool<{ nodes: Array<{ opacity: number; fill: unknown }> }>(
      await client.callTool({
        name: "boolean_op",
        arguments: { path: file, ids: [created.ids[1].id, created.ids[0].id], op: "union", return: "full" },
      }),
    );
    expect(unioned.nodes[0].opacity).toBe(0.4);
  });

  it("lists short tool descriptions and compact JSON, and serves help", async () => {
    const listed = await client.listTools();
    const addNodes = listed.tools.find((tool) => tool.name === "add_nodes");
    const total = listed.tools.reduce((sum, tool) => sum + (tool.description ?? "").length, 0);
    expect(addNodes?.description?.length ?? 0).toBeLessThanOrEqual(2500);
    expect(total).toBeLessThan(8000);
    expect(listed.tools.some((tool) => tool.name === "help")).toBe(true);
    const help = parseTool<{ topic: string; text: string }>(
      await client.callTool({ name: "help", arguments: { topic: "outline" } }),
    );
    expect(help.text.toLowerCase()).toContain("seam");

    const file = await tempFile("mcp-compact.design.json");
    parseTool(
      await client.callTool({
        name: "create_document",
        arguments: { path: file, name: "C", frame: { width: 80, height: 80, fill: "#ffffff" } },
      }),
    );
    const raw = (await client.callTool({
      name: "add_nodes",
      arguments: { path: file, nodes: [{ type: "rect", x: 8, y: 8, width: 12, height: 10, fill: "#3366ff" }] },
    })) as ToolResult;
    const text = textOf(raw);
    expect(text).not.toMatch(/\n\s{2}/);
    const added = JSON.parse(text) as { ids: Array<{ id: string; parent: string }>; nodes?: unknown };
    expect(added.nodes).toBeUndefined();
    expect(added.ids[0].parent).toBeTruthy();

    const bad = (await client.callTool({
      name: "update_nodes",
      arguments: { path: file, updates: [{ id: added.ids[0].id, patch: { fil: "#00ff00" } }] },
    })) as ToolResult;
    expect(bad.isError).toBe(true);
    expect(textOf(bad)).toMatch(/Unknown key "fil".*fill/);
  });

  it("shares paint and color as definitions without changing what the schemas accept", async () => {
    // The SDK converts with these options; an empty registry gives the fully inlined schema.
    const sdk = { target: "draft-7", io: "input" } as const;
    const noIds = { ...sdk, metadata: z.registry<Record<string, unknown>>() };
    for (const schema of [paintSchema, outlineSchema, effectSchema, colorAdjustSchema]) {
      const shared = z.toJSONSchema(schema, sdk) as Record<string, unknown>;
      const inline = z.toJSONSchema(schema, noIds);
      expect(inlineRefs(shared, (shared.definitions ?? {}) as Record<string, unknown>)).toEqual(inlineRefs(inline, {}));
    }
    const listed = await client.listTools();
    for (const tool of listed.tools) inlineRefs(tool.inputSchema, (tool.inputSchema.definitions ?? {}) as Record<string, unknown>);
    const addNodes = listed.tools.find((tool) => tool.name === "add_nodes")!.inputSchema as Record<string, unknown>;
    const definitions = addNodes.definitions as Record<string, { properties: Record<string, unknown> }>;
    const node = definitions.__schema0.properties;
    const paint = inlineRefs(paintSchema.optional().toJSONSchema(noIds), {});
    expect(inlineRefs(node.fill, definitions)).toEqual(paint);
    expect(inlineRefs(node.stroke, definitions)).toEqual(paint);
    expect(JSON.stringify(node.fill)).toContain("#/definitions/paint");
  });

  it("lists every tool once in the README", async () => {
    const readme = await readFile(path.join(ROOT, "README.md"), "utf8");
    const listed = [...readme.matchAll(/^- `([a-z_]+)`: /gm)].map((match) => match[1]).sort();
    const tools = (await client.listTools()).tools.map((tool) => tool.name).sort();
    expect(listed).toEqual(tools);
    expect(readme).toContain(`Tools (${tools.length}):`);
  });

  it("names create_design in the server instructions", () => {
    const instructions = client.getInstructions() ?? "";
    expect(instructions).toContain("mcp__local-design__create_design");
    // Without the op tools' schemas the model guesses op arguments and calls help repeatedly.
    for (const tool of ["create_document", "add_nodes", "export_png"]) expect(instructions).toContain(tool);
  });

  it("update_frame patches only the given fields and reports a missing frame as an error", async () => {
    const file = await tempFile("mcp-update-frame.design.json");
    const created = parseTool<{ frames: Array<{ id: string }> }>(
      await client.callTool({ name: "create_document", arguments: { path: file, frame: { name: "F", width: 64, height: 48, fill: "#112233" } } }),
    );
    const frameId = created.frames[0].id;
    const updated = parseTool<{ name: string; width: number; height: number; fill: string; x: number }>(
      await client.callTool({ name: "update_frame", arguments: { path: file, id: frameId, width: 80, fill: null } }),
    );
    expect(updated).toMatchObject({ name: "F", width: 80, height: 48, x: 0 });
    expect(updated.fill ?? null).toBeNull();
    const missing = (await client.callTool({ name: "update_frame", arguments: { path: file, id: "nope", width: 10 } })) as ToolResult;
    expect(missing.isError).toBe(true);
    expect(textOf(missing)).toMatch(/nope/);
  });

  it("keeps the add_nodes tool definition within its tools/list budget", async () => {
    const listed = await client.listTools();
    const addNodes = listed.tools.find((tool) => tool.name === "add_nodes");
    expect(JSON.stringify(addNodes).length).toBeLessThanOrEqual(11_000);
  });

  it("explains empty nodes and treats an empty parentId as the first frame", async () => {
    const file = await tempFile("mcp-empty.design.json");
    parseTool(await client.callTool({ name: "create_document", arguments: { path: file, template: "Game icon 512" } }));
    const empty = (await client.callTool({ name: "add_nodes", arguments: { path: file, parentId: "", nodes: [] } })) as ToolResult;
    expect(empty.isError).toBe(true);
    expect(textOf(empty)).toContain("needs at least one node (omitted or empty parentId = the first frame) at nodes");
    const design = (await client.callTool({
      name: "create_design",
      arguments: { path: file, ops: [{ op: "add_nodes", parentId: "", nodes: [] }] },
    })) as ToolResult;
    expect(textOf(design)).toContain("ops[0] add_nodes: nodes: needs at least one node");
    const added = parseTool<{ ids: Array<{ parent: string; y: number }> }>(
      await client.callTool({
        name: "add_nodes",
        arguments: { path: file, parentId: "", nodes: [{ type: "rect", width: 10, height: 10, y: { bottom: 16 } }] },
      }),
    );
    expect(added.ids[0]).toMatchObject({ y: 486 });
  });

  it("places nodes by constraints in one add_nodes and takes flat update_nodes", async () => {
    const file = await tempFile("mcp-place.design.json");
    parseTool(await client.callTool({ name: "create_document", arguments: { path: file, template: "Game icon 512" } }));
    const added = parseTool<{ ids: Array<{ id: string; type: string; x: number; y: number; width: number; height: number }> }>(
      await client.callTool({
        name: "add_nodes",
        arguments: {
          path: file,
          nodes: [
            { type: "rect", name: "bg", width: 512, height: 512, fill: "#6c5ce7" },
            { type: "ellipse", name: "star", width: 280, height: 240, x: { center: "parent" }, y: 40, fill: "#ffd34d" },
            { type: "text", name: "GO", content: "GO", fontSize: 96, fill: "#ffffff", x: { center: "parent" }, y: { below: "star", gap: 16 } },
          ],
        },
      }),
    );
    const go = added.ids[2];
    expect(go.type).toBe("text");
    const saved = parseTool<{ x: number; metrics: { box: number[] } }>(
      await client.callTool({ name: "get_node", arguments: { path: file, id: go.id } }),
    );
    const [inkLeft, inkTop, inkRight] = saved.metrics.box;
    expect(Math.abs(go.x + (inkLeft + inkRight) / 2 - 256)).toBeLessThanOrEqual(1);
    expect(Math.abs(go.y + inkTop - (40 + 240 + 16))).toBeLessThanOrEqual(1);

    const flat = parseTool<{ ids: Array<{ id: string; x: number }> }>(
      await client.callTool({ name: "update_nodes", arguments: { path: file, updates: [{ id: added.ids[1].id, x: 20, fill: "#00b894" }] } }),
    );
    expect(flat.ids[0].x).toBe(20);
    const bad = (await client.callTool({
      name: "add_nodes",
      arguments: { path: file, nodes: [{ type: "rect", width: 4, height: 4, x: { middle: "parent" } }] },
    })) as ToolResult;
    expect(bad.isError).toBe(true);
    expect(textOf(bad)).toContain("middle is for y; x takes center|left|right");
    const stringY = (await client.callTool({
      name: "add_nodes",
      arguments: { path: file, nodes: [{ type: "rect", width: 4, height: 4, y: "120" }] },
    })) as ToolResult;
    expect(stringY.isError).toBe(true);
    expect(textOf(stringY)).toContain('y: {below: "star", gap: 16}');
    const nested = (await client.callTool({
      name: "add_nodes",
      arguments: { path: file, nodes: [{ type: "group", children: [{ type: "rect", width: 4, height: 4, x: { center: "parent" } }] }] },
    })) as ToolResult;
    expect(nested.isError).toBe(true);
    expect(textOf(nested)).toContain("top-level add_nodes entries only");
  });

  it("create_design builds an icon in one call: create, placed nodes, export with preview", async () => {
    const file = await tempFile("mcp-create-design.design.json");
    const out = path.join(path.dirname(file), "icon.png");
    const result = (await client.callTool({
      name: "create_design",
      arguments: {
        path: file,
        ops: [
          { op: "create_document", template: "Game icon 512", name: "icon" },
          {
            op: "add_nodes",
            nodes: [
              { type: "rect", name: "bg", width: 512, height: 512, cornerRadius: 112, fill: "#6c5ce7" },
              { type: "ellipse", name: "star", width: 280, height: 240, x: { center: "parent" }, y: 40, fill: "#ffd34d" },
              { type: "text", name: "GO", content: "GO", fontSize: 96, fill: "#ffffff", x: { center: "parent" }, y: { below: "star", gap: 16 } },
            ],
          },
          { op: "update_nodes", updates: [{ id: "star", fill: "#ffcc00" }] },
          { op: "export_png", outPath: out, preview: 128 },
        ],
      },
    })) as ToolResult & { content: Array<{ type: string; text?: string; data?: string }> };
    expect(result.isError).toBeFalsy();
    expect(result.content.map((item) => item.type)).toEqual(["text", "image"]);
    const summary = JSON.parse(textOf(result)) as { saved: boolean; steps: Array<{ op: string; warnings?: Array<{ code: string }> }> };
    expect(summary.saved).toBe(true);
    expect(summary.steps.map((step) => step.op)).toEqual(["create_document", "add_nodes", "update_nodes", "export_png"]);
    expect(summary.steps[3].warnings?.map((w) => w.code)).not.toContain("near_edge");
    expect(readPngSize(Buffer.from(result.content[1].data!, "base64"))).toEqual({ width: 128, height: 128 });
    expect(readPngSize(await readFile(out))).toEqual({ width: 512, height: 512 });

    const nodes = parseTool<Array<{ id: string; name: string }>>(await client.callTool({ name: "list_nodes", arguments: { path: file } }));
    expect(nodes.map((node) => node.name)).toEqual(["bg", "star", "GO"]);
    const star = parseTool<{ fill: string }>(await client.callTool({ name: "get_node", arguments: { path: file, id: nodes[1].id } }));
    expect(star.fill).toBe("#ffcc00");
    const go = parseTool<{ x: number; metrics: { box: number[] } }>(
      await client.callTool({ name: "get_node", arguments: { path: file, id: nodes[2].id } }),
    );
    expect(Math.abs(go.x + (go.metrics.box[0] + go.metrics.box[2]) / 2 - 256)).toBeLessThanOrEqual(1);
  });

  it("wraps text with textAutoResize fixed-width from add_nodes, update_nodes and create_design", async () => {
    // No i or j: their dots would read as lines of their own in the PNG bands.
    const sentence = "Two brown foxes run over a lazy cat and a dog";
    const text = { type: "text", content: sentence, fontSize: 24, fill: "#000000", x: 10, y: 10 };
    const file = await tempFile("mcp-wrap.design.json");
    parseTool(await client.callTool({ name: "create_document", arguments: { path: file, frame: { width: 400, height: 300, fill: "#ffffff" } } }));
    const lines = async () => {
      const out = path.join(path.dirname(file), `wrap-${Date.now()}-${Math.random()}.png`);
      parseTool(await client.callTool({ name: "export_png", arguments: { path: file, outPath: out } }));
      return pngDarkBands(await readFile(out)).length;
    };
    type Ids = { ids: Array<{ id: string; width: number; height: number }> };

    const added = parseTool<Ids>(
      await client.callTool({ name: "add_nodes", arguments: { path: file, nodes: [{ ...text, textAutoResize: "fixed-width", width: 160 }] } }),
    );
    expect(added.ids[0].width).toBe(160);
    expect(added.ids[0].height).toBeCloseTo((await lines()) * 24 * 1.2, 5);
    expect(await lines()).toBeGreaterThanOrEqual(3);

    const id = added.ids[0].id;
    parseTool(await client.callTool({ name: "update_nodes", arguments: { path: file, updates: [{ id, textAutoResize: "auto-width" }] } }));
    expect(await lines()).toBe(1);
    const updated = parseTool<Ids>(
      await client.callTool({ name: "update_nodes", arguments: { path: file, updates: [{ id, textAutoResize: "fixed-width", width: 220 }] } }),
    );
    expect(updated.ids[0].width).toBe(220);
    expect(await lines()).toBeGreaterThan(1);
    expect(updated.ids[0].height).toBeCloseTo((await lines()) * 24 * 1.2, 5);

    // Without a width, fixed-width keeps the width the text measures as auto-width (one line).
    parseTool(await client.callTool({ name: "delete_nodes", arguments: { path: file, ids: [id] } }));
    const pair = parseTool<Ids>(
      await client.callTool({
        name: "add_nodes",
        arguments: { path: file, nodes: [{ ...text, content: "Hello world" }, { ...text, content: "Hello world", y: 100, textAutoResize: "fixed-width" }] },
      }),
    );
    expect(pair.ids[1].width).toBe(pair.ids[0].width);
    expect(await lines()).toBe(2);

    const designFile = await tempFile("mcp-wrap-design.design.json");
    const png = path.join(path.dirname(designFile), "wrap-design.png");
    parseTool(
      await client.callTool({
        name: "create_design",
        arguments: {
          path: designFile,
          ops: [
            { op: "create_document", frame: { width: 400, height: 300, fill: "#ffffff" } },
            { op: "add_nodes", nodes: [{ ...text, textAutoResize: "fixed-width", width: 120 }] },
            { op: "export_png", outPath: png },
          ],
        },
      }),
    );
    expect(pngDarkBands(await readFile(png)).length).toBeGreaterThanOrEqual(4);
  });

  it("create_design writes nothing when an op fails, and rejects unknown ops", async () => {
    const file = await tempFile("mcp-create-design-fail.design.json");
    parseTool(await client.callTool({ name: "create_document", arguments: { path: file, name: "Keep" } }));
    const before = await readFile(file, "utf8");
    const out = path.join(path.dirname(file), "never.png");
    const failed = (await client.callTool({
      name: "create_design",
      arguments: {
        path: file,
        ops: [
          { op: "add_nodes", nodes: [{ type: "rect", width: 10, height: 10 }] },
          { op: "export_png", outPath: out },
          { op: "update_nodes", updates: [{ id: "missing", x: 1 }] },
        ],
      },
    })) as ToolResult;
    expect(failed.isError).toBe(true);
    const body = JSON.parse(textOf(failed)) as { saved: boolean; steps: unknown[]; error: { index: number; op: string; message: string } };
    expect(body.saved).toBe(false);
    expect(body.steps).toHaveLength(2);
    expect(body.error).toMatchObject({ index: 2, op: "update_nodes" });
    expect(body.error.message).toContain("missing");
    expect(await readFile(file, "utf8")).toBe(before);
    await expect(readFile(out)).rejects.toThrow();

    const unknown = (await client.callTool({ name: "create_design", arguments: { path: file, ops: [{ op: "get_node", id: "x" }] } })) as ToolResult;
    expect(unknown.isError).toBe(true);
    const badKey = (await client.callTool({
      name: "create_design",
      arguments: { path: file, ops: [{ op: "add_nodes", path: file, nodes: [{ type: "rect" }] }] },
    })) as ToolResult;
    expect(badKey.isError).toBe(true);
    expect(textOf(badKey)).toContain('ops[0] add_nodes: Unknown key "path"');
    const lateCreate = (await client.callTool({
      name: "create_design",
      arguments: { path: file, ops: [{ op: "add_frame" }, { op: "create_document" }] },
    })) as ToolResult;
    expect(textOf(lateCreate)).toContain("create_document must be the first op");
    expect(await readFile(file, "utf8")).toBe(before);
  });

  it("create_design makes missing output folders and writes nothing when an export cannot be written", async () => {
    const file = await tempFile("mcp-create-design-out.design.json");
    const dir = path.dirname(file);
    const out = path.join(dir, "new", "folder", "icon.png");
    const draw = [
      { op: "create_document", frame: { width: 32, height: 32 } },
      { op: "add_nodes", nodes: [{ type: "rect", width: 10, height: 10 }] },
    ];
    const made = parseTool<{ saved: boolean }>(
      await client.callTool({ name: "create_design", arguments: { path: file, ops: [...draw, { op: "export_png", outPath: out }] } }),
    );
    expect(made.saved).toBe(true);
    expect((await readFile(out)).length).toBeGreaterThan(0);

    const other = path.join(dir, "other.design.json");
    await writeFile(path.join(dir, "blocker"), "file");
    const failed = (await client.callTool({
      name: "create_design",
      arguments: { path: other, ops: [...draw, { op: "export_svg", outPath: path.join(dir, "blocker", "icon.svg") }] },
    })) as ToolResult;
    expect(failed.isError).toBe(true);
    expect(JSON.parse(textOf(failed))).toMatchObject({ saved: false, error: { index: 2, op: "export_svg" } });
    await expect(readFile(other)).rejects.toThrow();
  });

  it("rejects unknown tool keys and names them", async () => {
    const file = await tempFile("mcp-unknown-keys.design.json");
    parseTool(await client.callTool({ name: "create_document", arguments: { path: file, name: "U" } }));
    const outDir = path.dirname(file);

    const scales = (await client.callTool({
      name: "export_all",
      arguments: { path: file, outDir, scales: ["2x"] },
    })) as ToolResult;
    expect(scales.isError).toBe(true);
    expect(textOf(scales)).toContain('Unknown key "scales" on export_all. Did you mean "sizes"?');

    const scale = (await client.callTool({
      name: "export_png",
      arguments: { path: file, outPath: path.join(outDir, "u.png"), scale: "2x" },
    })) as ToolResult;
    expect(scale.isError).toBe(true);
    expect(textOf(scale)).toContain('Unknown key "scale" on export_png. Did you mean "size"?');

    const nonsense = (await client.callTool({
      name: "list_frames",
      arguments: { path: file, qqzzxv: 1 },
    })) as ToolResult;
    expect(nonsense.isError).toBe(true);
    expect(textOf(nonsense)).toContain('Unknown key "qqzzxv" on list_frames.');
    expect(textOf(nonsense)).not.toContain("Did you mean");

    const frame = (await client.callTool({
      name: "create_document",
      arguments: { path: file, frame: { width: 10, heigth: 10 } },
    })) as ToolResult;
    expect(frame.isError).toBe(true);
    expect(textOf(frame)).toMatch(/Unknown key "heigth" on frame\. Did you mean "height"\?/);

    const node = (await client.callTool({
      name: "add_nodes",
      arguments: { path: file, nodes: [{ type: "rect", width: 4, height: 4, fil: "#000000" }] },
    })) as ToolResult;
    expect(node.isError).toBe(true);
    expect(textOf(node)).toMatch(/Unknown key "fil".*Did you mean "fill"/);
  });

  it("sets style tokens, binds nodes, reports usage, and checks a set", async () => {
    const file = await tempFile("mcp-style.design.json");
    const created = parseTool<{ frames: Array<{ id: string }> }>(
      await client.callTool({
        name: "create_document",
        arguments: { path: file, name: "S", frame: { width: 64, height: 64, fill: "#ffffff" } },
      }),
    );
    const frameA = created.frames[0].id;
    const frameB = parseTool<{ id: string }>(
      await client.callTool({ name: "add_frame", arguments: { path: file, width: 64, height: 64, x: 100 } }),
    ).id;
    const set = parseTool<{ style: { colors: Record<string, string> }; changed: string[] }>(
      await client.callTool({
        name: "set_style",
        arguments: { path: file, colors: { brand: "#ff0000", ink: "#111111" }, outlines: { line: { width: 4, color: "ink" } } },
      }),
    );
    expect(set.style.colors).toEqual({ brand: "#ff0000", ink: "#111111" });
    expect(set.changed).toEqual([]);

    const ids: string[] = [];
    for (const frameId of [frameA, frameB]) {
      const added = parseTool<{ ids: Array<{ id: string }> }>(
        await client.callTool({
          name: "add_nodes",
          arguments: {
            path: file,
            parentId: frameId,
            nodes: [{ type: "group", use: { outline: "line" }, children: [{ type: "rect", x: 12, y: 12, width: 40, height: 40, use: { fill: "brand" } }] }],
          },
        }),
      );
      ids.push(...added.ids.map((item) => item.id));
    }
    const rects = ids.filter((id) => id.startsWith("rect_"));

    const changed = parseTool<{ changed: string[] }>(
      await client.callTool({ name: "set_style", arguments: { path: file, colors: { brand: "#0000ff" } } }),
    );
    expect(changed.changed.sort()).toEqual([...rects].sort());
    for (const id of rects) {
      const got = parseTool<{ fill: string }>(await client.callTool({ name: "get_node", arguments: { path: file, id } }));
      expect(got.fill).toBe("#0000ff");
    }

    const style = parseTool<{ colors: Record<string, { value: string; nodes: string[] }>; outlines: Record<string, { nodes: string[] }> }>(
      await client.callTool({ name: "get_style", arguments: { path: file } }),
    );
    expect(style.colors.brand).toEqual({ value: "#0000ff", nodes: rects });
    expect(style.colors.ink.nodes).toHaveLength(2);
    expect(style.outlines.line.nodes).toHaveLength(2);

    const inUse = (await client.callTool({ name: "set_style", arguments: { path: file, colors: { brand: null } } })) as ToolResult;
    expect(inUse.isError).toBe(true);
    expect(textOf(inUse)).toContain(`color "brand" is used by ${rects[0]}, ${rects[1]}`);

    const typo = (await client.callTool({ name: "set_style", arguments: { path: file, colours: { a: "#fff" } } })) as ToolResult;
    expect(typo.isError).toBe(true);
    expect(textOf(typo)).toContain('Unknown key "colours" on set_style. Did you mean "colors"?');
    const tokenTypo = (await client.callTool({
      name: "set_style",
      arguments: { path: file, outlines: { line: { widt: 4, color: "ink" } } },
    })) as ToolResult;
    expect(tokenTypo.isError).toBe(true);
    expect(textOf(tokenTypo)).toMatch(/Unknown key "widt" on outline token\. Did you mean "width"\?/);
    const badName = (await client.callTool({ name: "set_style", arguments: { path: file, colors: { constructor: "#fff" } } })) as ToolResult;
    expect(badName.isError).toBe(true);
    expect(textOf(badName)).toMatch(/reserved/);
    // The MCP input parser strips __proto__ keys, so they never reach the document.
    const proto = parseTool<{ style: Record<string, unknown> }>(
      await client.callTool({ name: "set_style", arguments: JSON.parse(`{"path":${JSON.stringify(file)},"colors":{"__proto__":"#ffffff"}}`) }),
    );
    expect(Object.keys(proto.style.colors as object).sort()).toEqual(["brand", "ink"]);
    expect(await readFile(file, "utf8")).not.toContain("__proto__");
    const injected = (await client.callTool({ name: "set_style", arguments: { path: file, colors: { x: '#fff" onload="1' } } })) as ToolResult;
    expect(injected.isError).toBe(true);
    expect(textOf(injected)).toMatch(/#RGB/);
    const useTypo = (await client.callTool({
      name: "update_nodes",
      arguments: { path: file, updates: [{ id: rects[0], patch: { use: { fil: "brand" } } }] },
    })) as ToolResult;
    expect(useTypo.isError).toBe(true);
    expect(textOf(useTypo)).toMatch(/Unknown key "fil" on rect patch\.use\. Did you mean "fill"\?/);

    const clean = parseTool<{ summary: { frames: number; outliers: number; paletteSize: number }; outliers: unknown[] }>(
      await client.callTool({ name: "check_set", arguments: { paths: [file] } }),
    );
    expect(clean.summary).toMatchObject({ frames: 2, outliers: 0, paletteSize: 2 });
    parseTool(
      await client.callTool({
        name: "update_nodes",
        arguments: { path: file, updates: [{ id: rects[1], patch: { fill: "#00ff00" } }] },
      }),
    );
    const raw = (await client.callTool({ name: "check_set", arguments: { paths: [file] } })) as ToolResult;
    expect(textOf(raw)).not.toMatch(/\n\s{2}/);
    const flagged = JSON.parse(textOf(raw)) as { outliers: Array<{ kind: string; nodeId: string; frameId: string }> };
    expect(flagged.outliers).toEqual([expect.objectContaining({ kind: "off_palette", nodeId: rects[1], frameId: frameB })]);

    const notDoc = (await client.callTool({ name: "check_set", arguments: { paths: ["/etc/passwd"] } })) as ToolResult;
    expect(notDoc.isError).toBe(true);
    expect(textOf(notDoc)).toMatch(/\.design\.json documents only/);
    const unknownOption = (await client.callTool({ name: "check_set", arguments: { paths: [file], pallete: ["#fff"] } })) as ToolResult;
    expect(unknownOption.isError).toBe(true);
    expect(textOf(unknownOption)).toMatch(/Unknown key "pallete" on check_set\. Did you mean "palette"\?/);

    const help = parseTool<{ text: string }>(await client.callTool({ name: "help", arguments: { topic: "style" } }));
    expect(help.text).toContain("check_set");
  });
});
