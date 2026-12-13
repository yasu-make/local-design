#!/usr/bin/env node
import { editorSelections } from "../server/editor-selection.js";
import { McpServer, type ToolCallback } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { TOOL_NAME, TOOL_VERSION } from "../constants.js";
import { CREATE_DESIGN_MAX_OPS, CREATE_DESIGN_OPS, createDesign, type DesignOp } from "../core/create-design.js";
import { contactSheetOp } from "../core/contact-sheet.js";
import { unknownKeysMessage } from "../core/keys.js";
import { downscalePng } from "../core/png.js";
import {
  addFrameOp,
  addNodesOp,
  booleanNodesOp,
  createDocumentFile,
  deleteNodesOp,
  duplicateNodesOp,
  exportAllOp,
  exportPngWithImageOp,
  exportSvgOp,
  alignNodesOp,
  distributeNodesOp,
  exportReviewOp,
  getNodeOp,
  groupNodesOp,
  listFramesOp,
  listNodesOp,
  openDocumentFile,
  getStyleOp,
  reorderNodesOp,
  setStyleOp,
  ungroupNodeOp,
  updateFrameOp,
  updateNodesOp,
  vectorizeImageOp,
} from "../core/ops.js";
import { checkSet, SET_CHECK_MAX_FILES } from "../core/set-check.js";
import { toMcpJson } from "../core/serialize.js";
import {
  blendModeSchema,
  colorAdjustSchema,
  effectSchema,
  outlineSchema,
  paintSchema,
  PLACEMENT_FORMS,
  shapeSpecSchema,
  textAutoResizeSchema,
  textPathSchema,
  vignetteSchema,
} from "../core/schema.js";
import type { PlacedNodeInput, ReorderAction } from "../core/types.js";
import { SERVER_INSTRUCTIONS, TOOL_DESCRIPTIONS } from "./descriptions.js";
import { HELP_TOPICS, helpTopic } from "./help.js";

function ok(value: unknown) {
  return { content: [{ type: "text" as const, text: toMcpJson(value) }] };
}

function imageBlock(png: Buffer) {
  return { type: "image" as const, data: png.toString("base64"), mimeType: "image/png" };
}

/** Largest preview width export_png returns when asked. */
const MAX_PREVIEW_WIDTH = 256;
const previewShape = z.number().int().positive().max(MAX_PREVIEW_WIDTH).optional();

function fail(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return {
    isError: true,
    content: [{ type: "text" as const, text: message }],
  };
}

function strictInput<Shape extends z.ZodRawShape>(where: string, shape: Shape) {
  const allowed = Object.keys(shape);
  return z.strictObject(shape, {
    error: (issue) =>
      issue.code === "unrecognized_keys" ? unknownKeysMessage(issue.keys, allowed, where) : undefined,
  });
}

type StrictInput<Shape extends z.ZodRawShape> = ReturnType<typeof strictInput<Shape>>;

const returnShape = z.enum(["ids", "full"]).optional();

const nodeFields = {
  type: z.enum(["rect", "ellipse", "line", "path", "text", "image", "group"]),
  parentId: z.string().optional(),
  name: z.string().optional(),
  width: z.number().optional(),
  height: z.number().optional(),
  rotation: z.number().optional(),
  scaleX: z.number().optional(),
  scaleY: z.number().optional(),
  opacity: z.number().optional(),
  visible: z.boolean().optional(),
  locked: z.boolean().optional(),
  fill: paintSchema.optional(),
  stroke: paintSchema.optional(),
  strokeWidth: z.number().optional(),
  strokeAlign: z.enum(["inside", "center", "outside"]).optional(),
  strokeLineJoin: z.enum(["miter", "round", "bevel"]).optional(),
  strokeLineCap: z.enum(["butt", "round", "square"]).optional(),
  cornerRadius: z.number().optional(),
  d: z.string().optional(),
  shape: shapeSpecSchema.optional(),
  widthProfile: z.array(z.number()).optional(),
  content: z.string().optional(),
  fontFamily: z.string().optional(),
  fontSize: z.number().optional(),
  fontWeight: z.number().optional(),
  textAlign: z.enum(["left", "center", "right"]).optional(),
  letterSpacing: z.number().optional(),
  lineHeight: z.number().optional(),
  textAutoResize: textAutoResizeSchema.optional(),
  textPath: textPathSchema.nullable().optional(),
  src: z.string().optional(),
  x1: z.number().optional(),
  y1: z.number().optional(),
  x2: z.number().optional(),
  y2: z.number().optional(),
  effects: z.array(effectSchema).optional(),
  outline: outlineSchema.nullable().optional(),
  clip: z.boolean().optional(),
  mask: z.enum(["alpha", "luminance"]).nullable().optional(),
  component: z.boolean().optional(),
  instanceOf: z.string().nullable().optional(),
  overrides: z.record(z.string(), z.record(z.string(), z.unknown())).nullable().optional(),
  adjust: colorAdjustSchema.nullable().optional(),
  fit: z.enum(["fill", "cover", "contain"]).optional(),
  pivotX: z.number().optional(),
  pivotY: z.number().optional(),
  seam: z.boolean().optional(),
  role: z.enum(["shape", "decor"]).optional(),
  blendMode: blendModeSchema.optional(),
  // Passthrough so core reports unknown binding keys with a suggestion.
  use: z
    .object({
      fill: z.string().nullable().optional(),
      stroke: z.string().nullable().optional(),
      outline: z.string().nullable().optional(),
      glow: z.string().nullable().optional(),
    })
    .passthrough()
    .nullable()
    .optional(),
};

/** x/y: a number or a placement object; core parses placements (same path as update_nodes). */
const placementShape = z
  .union([z.number(), z.record(z.string(), z.unknown())], {
    error: `x/y must be a number or a placement object. Use ${PLACEMENT_FORMS.x} | ${PLACEMENT_FORMS.y}`,
  })
  .optional();

/** One recursive node schema so tools/list carries the node fields once; core rejects placements on nested children. */
const addNodeShape: z.ZodType<PlacedNodeInput> = z.lazy(
  () =>
    z
      .object({
        ...nodeFields,
        x: placementShape,
        y: placementShape,
        children: z.array(addNodeShape).optional(),
      })
      .passthrough() as z.ZodType<PlacedNodeInput>,
);

const frameInputShape = strictInput("frame", {
  name: z.string().optional(),
  x: z.number().optional(),
  y: z.number().optional(),
  width: z.number().optional(),
  height: z.number().optional(),
  fill: z.string().nullable().optional(),
  adjust: colorAdjustSchema.nullable().optional(),
  vignette: vignetteSchema.nullable().optional(),
});

const server = new McpServer({ name: TOOL_NAME, version: TOOL_VERSION }, { instructions: SERVER_INSTRUCTIONS });

/** Per-op schemas for `create_design`: the tool's own input with `op` in place of `path`. */
const designOpSchemas = new Map<string, z.ZodType>();

/** Registers a tool; a thrown error becomes an isError result with its message. */
function registerTool<Shape extends z.ZodRawShape>(
  name: string,
  config: { title: string; description: string; inputSchema: Shape },
  handler: (args: z.output<StrictInput<Shape>>) => Promise<CallToolResult>,
) {
  const guarded: ToolCallback<StrictInput<Shape>> = async (args) => {
    try {
      return await handler(args);
    } catch (error) {
      return fail(error);
    }
  };
  server.registerTool<z.ZodRawShape, StrictInput<Shape>>(
    name,
    { ...config, inputSchema: strictInput(name, config.inputSchema) },
    guarded,
  );
  if ((CREATE_DESIGN_OPS as readonly string[]).includes(name)) {
    const { path: _path, ...rest } = config.inputSchema;
    designOpSchemas.set(name, strictInput(`create_design op ${name}`, { op: z.literal(name), ...rest }));
  }
}

function parseDesignOps(ops: Array<{ op: string }>): DesignOp[] {
  return ops.map((op, index) => {
    const parsed = designOpSchemas.get(op.op)!.safeParse(op);
    if (parsed.success) return parsed.data as DesignOp;
    const issues = parsed.error.issues.map((issue) => (issue.path.length ? `${issue.path.join(".")}: ${issue.message}` : issue.message));
    throw new Error(`ops[${index}] ${op.op}: ${issues.join("; ")}`);
  });
}

registerTool(
  "create_document",
  {
    title: "Create document",
    description: TOOL_DESCRIPTIONS.create_document,
    inputSchema: {
      path: z.string(),
      name: z.string().optional(),
      frame: z.union([frameInputShape, z.literal(false)]).optional(),
      template: z.string().optional(),
    },
  },
  async ({ path: filePath, name, frame, template }) => {
    const { path: created, document: doc } = await createDocumentFile(filePath, name, frame, template);
    return ok({
      path: created,
      name: doc.name,
      revision: doc.revision,
      pages: doc.pages.length,
      frames: doc.pages[0]?.frames.map((item) => ({
        id: item.id,
        name: item.name,
        width: item.width,
        height: item.height,
        fill: item.fill,
      })),
    });
  },
);

registerTool(
  "open_document",
  {
    title: "Open document",
    description: TOOL_DESCRIPTIONS.open_document,
    inputSchema: { path: z.string() },
  },
  async ({ path: filePath }) => ok(await openDocumentFile(filePath)),
);

registerTool(
  "get_editor_selection",
  {
    title: "Read shared editor selection",
    description: TOOL_DESCRIPTIONS.get_editor_selection,
    inputSchema: { path: z.string() },
  },
  async ({ path }) => ok({ windows: editorSelections(path) }),
);

registerTool(
  "list_frames",
  {
    title: "List frames",
    description: TOOL_DESCRIPTIONS.list_frames,
    inputSchema: { path: z.string() },
  },
  async ({ path: filePath }) => ok(await listFramesOp(filePath)),
);

registerTool(
  "list_nodes",
  {
    title: "List nodes",
    description: TOOL_DESCRIPTIONS.list_nodes,
    inputSchema: { path: z.string(), frameId: z.string().optional() },
  },
  async ({ path: filePath, frameId }) => ok(await listNodesOp(filePath, frameId)),
);

registerTool(
  "get_node",
  {
    title: "Get node",
    description: TOOL_DESCRIPTIONS.get_node,
    inputSchema: { path: z.string(), id: z.string() },
  },
  async ({ path: filePath, id }) => ok(await getNodeOp(filePath, id)),
);

registerTool(
  "add_nodes",
  {
    title: "Add nodes",
    description: TOOL_DESCRIPTIONS.add_nodes,
    inputSchema: {
      path: z.string(),
      parentId: z.string().optional(),
      nodes: z.array(addNodeShape).min(1, "needs at least one node (omitted or empty parentId = the first frame)"),
      return: returnShape,
    },
  },
  async ({ path: filePath, parentId, nodes, return: returnMode }) => ok(await addNodesOp(filePath, nodes, parentId, returnMode)),
);

registerTool(
  "update_nodes",
  {
    title: "Update nodes",
    description: TOOL_DESCRIPTIONS.update_nodes,
    inputSchema: {
      path: z.string(),
      updates: z.array(z.object({ id: z.string(), patch: z.record(z.string(), z.unknown()).optional() }).catchall(z.unknown())).min(1),
      return: returnShape,
    },
  },
  async ({ path: filePath, updates, return: returnMode }) => ok(await updateNodesOp(filePath, updates, returnMode)),
);

registerTool(
  "delete_nodes",
  {
    title: "Delete nodes",
    description: TOOL_DESCRIPTIONS.delete_nodes,
    inputSchema: { path: z.string(), ids: z.array(z.string()).min(1), return: returnShape },
  },
  async ({ path: filePath, ids, return: returnMode }) => ok(await deleteNodesOp(filePath, ids, returnMode)),
);

registerTool(
  "group_nodes",
  {
    title: "Group nodes",
    description: TOOL_DESCRIPTIONS.group_nodes,
    inputSchema: { path: z.string(), ids: z.array(z.string()).min(1), return: returnShape },
  },
  async ({ path: filePath, ids, return: returnMode }) => ok(await groupNodesOp(filePath, ids, returnMode)),
);

registerTool(
  "ungroup_node",
  {
    title: "Ungroup node",
    description: TOOL_DESCRIPTIONS.ungroup_node,
    inputSchema: { path: z.string(), id: z.string(), return: returnShape },
  },
  async ({ path: filePath, id, return: returnMode }) => ok(await ungroupNodeOp(filePath, id, returnMode)),
);

registerTool(
  "duplicate_nodes",
  {
    title: "Duplicate nodes",
    description: TOOL_DESCRIPTIONS.duplicate_nodes,
    inputSchema: {
      path: z.string(),
      ids: z.array(z.string()).min(1),
      dx: z.number().optional(),
      dy: z.number().optional(),
      return: returnShape,
    },
  },
  async ({ path: filePath, ids, dx, dy, return: returnMode }) => ok(await duplicateNodesOp(filePath, ids, { x: dx, y: dy }, returnMode)),
);

registerTool(
  "boolean_op",
  {
    title: "Boolean operation",
    description: TOOL_DESCRIPTIONS.boolean_op,
    inputSchema: {
      path: z.string(),
      ids: z.array(z.string()).min(1),
      op: z.enum(["union", "subtract", "intersect", "exclude"]),
      radius: z.number().optional(),
      return: returnShape,
    },
  },
  async ({ path: filePath, ids, op, radius, return: returnMode }) => {
    return ok(
      await booleanNodesOp(
        filePath,
        ids,
        op,
        radius ?? 0,
        returnMode,
      ),
    );
  },
);

registerTool(
  "vectorize_image",
  {
    title: "Vectorize image",
    description: TOOL_DESCRIPTIONS.vectorize_image,
    inputSchema: {
      path: z.string(),
      id: z.string(),
      colors: z.number().int().min(2).max(32).optional(),
      detail: z.number().min(0.2).max(20).optional(),
      smooth: z.number().min(0).max(8).optional(),
      removeBackground: z.boolean().optional(),
      assetRoots: z.array(z.string()).optional(),
      return: returnShape,
    },
  },
  async ({ path: filePath, id, colors, detail, smooth, removeBackground, assetRoots, return: returnMode }) => {
    return ok(
      await vectorizeImageOp(
        filePath,
        id,
        { colors, detail, smooth, removeBackground, assetRoots },
        returnMode,
      ),
    );
  },
);

registerTool(
  "reorder_nodes",
  {
    title: "Reorder nodes",
    description: TOOL_DESCRIPTIONS.reorder_nodes,
    inputSchema: {
      path: z.string(),
      ids: z.array(z.string()).min(1),
      to: z.enum(["forward", "backward", "front", "back", "index"]),
      index: z.number().optional(),
      return: returnShape,
    },
  },
  async ({ path: filePath, ids, to, index, return: returnMode }) => {
    const action: ReorderAction =
      to === "index" ? { to: "index", index: index ?? 0 } : { to };
    return ok(await reorderNodesOp(filePath, ids, action, returnMode));
  },
);

registerTool(
  "align_nodes",
  {
    title: "Align nodes",
    description: TOOL_DESCRIPTIONS.align_nodes,
    inputSchema: {
      path: z.string(),
      ids: z.array(z.string()).min(1),
      align: z.enum(["left", "center", "right", "top", "middle", "bottom"]),
      relativeTo: z.enum(["auto", "parent", "selection"]).optional(),
      return: returnShape,
    },
  },
  async ({ path: filePath, ids, align, relativeTo, return: returnMode }) => ok(await alignNodesOp(filePath, ids, align, relativeTo ?? "auto", returnMode)),
);

registerTool(
  "distribute_nodes",
  {
    title: "Distribute nodes",
    description: TOOL_DESCRIPTIONS.distribute_nodes,
    inputSchema: {
      path: z.string(),
      ids: z.array(z.string()).min(2),
      axis: z.enum(["horizontal", "vertical"]),
      gap: z.number().optional(),
      return: returnShape,
    },
  },
  async ({ path: filePath, ids, axis, gap, return: returnMode }) => ok(await distributeNodesOp(filePath, ids, axis, gap, returnMode)),
);

registerTool(
  "add_frame",
  {
    title: "Add frame",
    description: TOOL_DESCRIPTIONS.add_frame,
    inputSchema: {
      path: z.string(),
      name: z.string().optional(),
      x: z.number().optional(),
      y: z.number().optional(),
      width: z.number().optional(),
      height: z.number().optional(),
      fill: z.string().nullable().optional(),
      adjust: colorAdjustSchema.nullable().optional(),
      vignette: vignetteSchema.nullable().optional(),
    },
  },
  async ({ path: filePath, name, x, y, width, height, fill, adjust, vignette }) => ok(await addFrameOp(filePath, { name, x, y, width, height, fill, adjust, vignette })),
);

registerTool(
  "update_frame",
  {
    title: "Update frame",
    description: TOOL_DESCRIPTIONS.update_frame,
    inputSchema: {
      path: z.string(),
      id: z.string(),
      name: z.string().optional(),
      x: z.number().optional(),
      y: z.number().optional(),
      width: z.number().optional(),
      height: z.number().optional(),
      fill: z.string().nullable().optional(),
      adjust: colorAdjustSchema.nullable().optional(),
      vignette: vignetteSchema.nullable().optional(),
    },
  },
  // Zod leaves absent optional keys out, so the rest is exactly the fields given.
  async ({ path: filePath, id, ...patch }) => ok(await updateFrameOp(filePath, id, patch)),
);

registerTool(
  "export_png",
  {
    title: "Export PNG",
    description: TOOL_DESCRIPTIONS.export_png,
    inputSchema: {
      path: z.string(),
      outPath: z.string(),
      frameId: z.string().optional(),
      ids: z.array(z.string()).optional(),
      size: z.string().optional(),
      preset: z.string().optional(),
      transparent: z.boolean().optional(),
      assetRoots: z.array(z.string()).optional(),
      preview: previewShape,
    },
  },
  async ({ path: filePath, outPath, frameId, ids, size, preset, transparent, assetRoots, preview }) => {
    const { png, ...summary } = await exportPngWithImageOp(filePath, outPath, { frameId, ids, size, preset, transparent, assetRoots });
    const content = [{ type: "text" as const, text: toMcpJson(summary) }];
    return { content: preview ? [...content, imageBlock(downscalePng(png, summary.width, summary.height, preview))] : content };
  },
);

registerTool(
  "export_svg",
  {
    title: "Export SVG",
    description: TOOL_DESCRIPTIONS.export_svg,
    inputSchema: {
      path: z.string(),
      outPath: z.string(),
      frameId: z.string().optional(),
      ids: z.array(z.string()).optional(),
      transparent: z.boolean().optional(),
      assetRoots: z.array(z.string()).optional(),
    },
  },
  async ({ path: filePath, outPath, frameId, ids, transparent, assetRoots }) => ok(await exportSvgOp(filePath, outPath, { frameId, ids, transparent, assetRoots })),
);

registerTool(
  "export_all",
  {
    title: "Export all frames",
    description: TOOL_DESCRIPTIONS.export_all,
    inputSchema: {
      path: z.string(),
      outDir: z.string(),
      formats: z.array(z.enum(["png", "svg"])).optional(),
      sizes: z.array(z.string()).optional(),
      preset: z.string().optional(),
      frameIds: z.array(z.string()).optional(),
      pattern: z.string().optional(),
      transparent: z.boolean().optional(),
      assetRoots: z.array(z.string()).optional(),
    },
  },
  async ({ path: filePath, outDir, formats, sizes, preset, frameIds, pattern, transparent, assetRoots }) => {
    return ok(
      await exportAllOp(filePath, { outDir, formats, sizes, preset, frameIds, pattern, transparent, assetRoots }),
    );
  },
);

registerTool(
  "export_review",
  {
    title: "Review at small sizes",
    description: TOOL_DESCRIPTIONS.export_review,
    inputSchema: {
      path: z.string(),
      frameId: z.string().optional(),
      sizes: z.array(z.string()).optional(),
      grayscale: z.boolean().optional(),
      outPath: z.string().optional(),
      assetRoots: z.array(z.string()).optional(),
    },
  },
  async ({ path: filePath, frameId, sizes, grayscale, outPath, assetRoots }) => {
    const { png, ...summary } = await exportReviewOp(filePath, { frameId, sizes, grayscale, outPath, assetRoots });
    return {
      content: [
        imageBlock(png),
        { type: "text" as const, text: toMcpJson(summary) },
      ],
    };
  },
);

const styleTokensShape = {
  colors: z.record(z.string(), z.string().nullable()).optional(),
  outlines: z
    .record(z.string(), strictInput("outline token", { width: z.number(), color: z.string() }).nullable())
    .optional(),
  glows: z
    .record(
      z.string(),
      strictInput("glow token", {
        color: z.string(),
        blur: z.number(),
        spread: z.number().optional(),
        opacity: z.number().optional(),
      }).nullable(),
    )
    .optional(),
};

registerTool(
  "set_style",
  {
    title: "Set style tokens",
    description: TOOL_DESCRIPTIONS.set_style,
    inputSchema: { path: z.string(), ...styleTokensShape },
  },
  async ({ path: filePath, ...patch }) => ok(await setStyleOp(filePath, patch)),
);

registerTool(
  "get_style",
  {
    title: "Get style tokens",
    description: TOOL_DESCRIPTIONS.get_style,
    inputSchema: { path: z.string() },
  },
  async ({ path: filePath }) => ok(await getStyleOp(filePath)),
);

registerTool(
  "check_set",
  {
    title: "Check icon set",
    description: TOOL_DESCRIPTIONS.check_set,
    inputSchema: {
      paths: z.array(z.string()).min(1).max(SET_CHECK_MAX_FILES),
      palette: z.array(z.string()).optional(),
      colorTolerance: z.number().min(0).max(442).optional(),
      outlineTolerance: z.number().min(0).optional(),
      outlineMinPx: z.number().min(0).optional(),
      silhouetteTolerance: z.number().min(0).optional(),
      assetRoots: z.array(z.string()).optional(),
    },
  },
  async ({ paths, ...options }) => ok(await checkSet({ files: paths, ...options })),
);

registerTool(
  "contact_sheet",
  {
    title: "Contact sheet",
    description: TOOL_DESCRIPTIONS.contact_sheet,
    inputSchema: {
      path: z.string(),
      paths: z.array(z.string()).optional(),
      frameIds: z.array(z.string()).optional(),
      cellSize: z.string().optional(),
      columns: z.number().int().min(1).optional(),
      grayscale: z.boolean().optional(),
      outPath: z.string().optional(),
      assetRoots: z.array(z.string()).optional(),
    },
  },
  async ({ path: filePath, ...options }) => {
    const { png, width, height, items, outPath } = await contactSheetOp(filePath, options);
    const summary = {
      width,
      height,
      items: items.map(({ file, frameId, name, warnings, error }) => ({ file, frameId, name, warnings, error })),
      outPath,
    };
    return { content: [imageBlock(png), { type: "text" as const, text: toMcpJson(summary) }] };
  },
);

registerTool(
  "create_design",
  {
    title: "Create design",
    description: TOOL_DESCRIPTIONS.create_design,
    inputSchema: {
      path: z.string(),
      ops: z
        .array(z.object({ op: z.enum(CREATE_DESIGN_OPS) }).passthrough())
        .min(1)
        .max(CREATE_DESIGN_MAX_OPS),
    },
  },
  async ({ path: filePath, ops }) => {
    const { preview, ...result } = await createDesign(filePath, parseDesignOps(ops));
    const content: Array<{ type: "text"; text: string } | ReturnType<typeof imageBlock>> = [
      { type: "text", text: toMcpJson(result) },
    ];
    if (preview) content.push(imageBlock(downscalePng(preview.png, preview.width, preview.height, preview.maxWidth)));
    return { isError: Boolean(result.error), content };
  },
);

registerTool(
  "help",
  {
    title: "Help",
    description: TOOL_DESCRIPTIONS.help,
    inputSchema: {
      topic: z.enum(HELP_TOPICS).optional(),
    },
  },
  async ({ topic }) => ok(helpTopic(topic)),
);

const transport = new StdioServerTransport();
await server.connect(transport);
