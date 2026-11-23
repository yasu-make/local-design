#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { COORDINATE_SYSTEM, STROKE_DEFAULT_HELP, TOOL_NAME, TOOL_VERSION } from "../constants.js";
import {
  addFrameOp,
  addNodesOp,
  booleanNodesOp,
  createDocumentFile,
  deleteNodesOp,
  duplicateNodesOp,
  exportAllOp,
  exportPngOp,
  exportSvgOp,
  getNodeOp,
  groupNodesOp,
  listFramesOp,
  listNodesOp,
  openDocumentFile,
  reorderNodesOp,
  ungroupNodeOp,
  updateFrameOp,
  updateNodesOp,
} from "../core/ops.js";
import type { AddNodeInput, BooleanOp, FrameInput, ReorderAction } from "../core/types.js";

function ok(value: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }] };
}

function fail(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return {
    isError: true,
    content: [{ type: "text" as const, text: message }],
  };
}

const colorStopShape = z.object({ offset: z.number(), color: z.string() });

const paintShape = z.union([
  z.string(),
  z.null(),
  z.object({
    type: z.literal("linear"),
    angle: z.number().optional(),
    x1: z.number().optional(),
    y1: z.number().optional(),
    x2: z.number().optional(),
    y2: z.number().optional(),
    stops: z.array(colorStopShape).min(2),
  }),
  z.object({
    type: z.literal("radial"),
    cx: z.number().optional(),
    cy: z.number().optional(),
    r: z.number().optional(),
    fx: z.number().optional(),
    fy: z.number().optional(),
    stops: z.array(colorStopShape).min(2),
  }),
]);

const effectShape = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("dropShadow"),
    x: z.number(),
    y: z.number(),
    blur: z.number(),
    spread: z.number().optional(),
    color: z.string(),
    opacity: z.number().optional(),
  }),
  z.object({
    type: z.literal("outerGlow"),
    blur: z.number(),
    spread: z.number().optional(),
    color: z.string(),
    opacity: z.number().optional(),
  }),
  z.object({
    type: z.literal("innerShadow"),
    x: z.number(),
    y: z.number(),
    blur: z.number(),
    spread: z.number().optional(),
    color: z.string(),
    opacity: z.number().optional(),
  }),
  z.object({
    type: z.literal("innerGlow"),
    blur: z.number(),
    spread: z.number().optional(),
    color: z.string(),
    opacity: z.number().optional(),
  }),
  z.object({
    type: z.literal("layerBlur"),
    blur: z.number(),
  }),
]);

const outlineShape = z.object({
  stroke: paintShape,
  strokeWidth: z.number(),
  strokeLineJoin: z.enum(["miter", "round", "bevel"]).optional(),
  detail: z.boolean().optional(),
  detailWidth: z.number().optional(),
});

const blendModeShape = z.enum([
  "normal",
  "multiply",
  "screen",
  "overlay",
  "darken",
  "lighten",
  "color-dodge",
  "color-burn",
  "hard-light",
  "soft-light",
  "difference",
  "exclusion",
  "hue",
  "saturation",
  "color",
  "luminosity",
]);

const addNodeShape: z.ZodType<AddNodeInput> = z.lazy(() =>
  z.object({
    type: z.enum(["rect", "ellipse", "line", "path", "text", "image", "group"]),
    parentId: z.string().optional(),
    name: z.string().optional(),
    x: z.number().optional(),
    y: z.number().optional(),
    width: z.number().optional(),
    height: z.number().optional(),
    rotation: z.number().optional(),
    scaleX: z.number().optional(),
    scaleY: z.number().optional(),
    opacity: z.number().optional(),
    visible: z.boolean().optional(),
    locked: z.boolean().optional(),
    fill: paintShape.optional(),
    stroke: paintShape.optional(),
    strokeWidth: z.number().optional(),
    strokeAlign: z.enum(["inside", "center", "outside"]).optional(),
    strokeLineJoin: z.enum(["miter", "round", "bevel"]).optional(),
    strokeLineCap: z.enum(["butt", "round", "square"]).optional(),
    cornerRadius: z.number().optional(),
    d: z.string().optional(),
    content: z.string().optional(),
    fontFamily: z.string().optional(),
    fontSize: z.number().optional(),
    fontWeight: z.number().optional(),
    src: z.string().optional(),
    x1: z.number().optional(),
    y1: z.number().optional(),
    x2: z.number().optional(),
    y2: z.number().optional(),
    effects: z.array(effectShape).optional(),
    outline: outlineShape.nullable().optional(),
    clip: z.boolean().optional(),
    children: z.array(addNodeShape).optional(),
    pivotX: z.number().optional(),
    pivotY: z.number().optional(),
    seam: z.boolean().optional(),
    role: z.enum(["shape", "decor"]).optional(),
    blendMode: blendModeShape.optional(),
  }) as z.ZodType<AddNodeInput>,
);

const frameInputShape = z.object({
  name: z.string().optional(),
  x: z.number().optional(),
  y: z.number().optional(),
  width: z.number().optional(),
  height: z.number().optional(),
  fill: z.string().nullable().optional(),
});

const server = new McpServer({ name: TOOL_NAME, version: TOOL_VERSION });

server.registerTool(
  "create_document",
  {
    title: "Create document",
    description:
      "Create a new local-design JSON document on disk. Pass `frame` to set the first artboard (width/height/fill; fill null = transparent) instead of the default 800x600 white frame. Pass `frame: false` to create a page with no frames, then call add_frame. Does not add an extra default frame when you supply your own spec.",
    inputSchema: {
      path: z.string(),
      name: z.string().optional(),
      frame: z.union([frameInputShape, z.literal(false)]).optional(),
    },
  },
  async ({ path: filePath, name, frame }) => {
    try {
      const doc = await createDocumentFile(filePath, name, frame as FrameInput | false | undefined);
      return ok({
        path: filePath,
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
    } catch (error) {
      return fail(error);
    }
  },
);

server.registerTool(
  "open_document",
  {
    title: "Open document",
    description: "Load and return a local-design JSON document from disk.",
    inputSchema: { path: z.string() },
  },
  async ({ path: filePath }) => {
    try {
      return ok(await openDocumentFile(filePath));
    } catch (error) {
      return fail(error);
    }
  },
);

server.registerTool(
  "list_frames",
  {
    title: "List frames",
    description: "List frames (artboards) in a document.",
    inputSchema: { path: z.string() },
  },
  async ({ path: filePath }) => {
    try {
      return ok(await listFramesOp(filePath));
    } catch (error) {
      return fail(error);
    }
  },
);

server.registerTool(
  "list_nodes",
  {
    title: "List nodes",
    description: "List nodes in a document, optionally scoped to a frame.",
    inputSchema: { path: z.string(), frameId: z.string().optional() },
  },
  async ({ path: filePath, frameId }) => {
    try {
      return ok(await listNodesOp(filePath, frameId));
    } catch (error) {
      return fail(error);
    }
  },
);

server.registerTool(
  "get_node",
  {
    title: "Get node",
    description: "Get a single node by id.",
    inputSchema: { path: z.string(), nodeId: z.string() },
  },
  async ({ path: filePath, nodeId }) => {
    try {
      return ok(await getNodeOp(filePath, nodeId));
    } catch (error) {
      return fail(error);
    }
  },
);

server.registerTool(
  "add_nodes",
  {
    title: "Add nodes",
    description: `Add one or more nodes to a frame or group. Returns {nodes, warnings}; groups include nested children with childIds. ${COORDINATE_SYSTEM} ${STROKE_DEFAULT_HELP} Fill/stroke: hex string (#RRGGBBAA is translucent), null, or a gradient {type:"linear", angle, stops} / {type:"radial", cx, cy, r, stops}. Hard-edged shine: two stops at the same offset, e.g. {offset:0.4,color:"#ffffff"} then {offset:0.4,color:"#ffffff00"}. blendMode: multiply|screen|overlay|... Effects: dropShadow, outerGlow, innerShadow, innerGlow, layerBlur. dropShadow/outerGlow work on clip groups, including inside an outlined parent. Groups rotate/scale around content center (path d bounds included, or pivotX/pivotY). outline is an exterior ring painted behind children; outline.detail draws only visible seams. outline.detailWidth is seam width. seam:false skips seams only; role:"decor" skips outline and seams (highlights, not the body). clip=true: first child is clipPath; nothing paints outside it. Omit width/height on group/path to size the box from content; group x/y and child x/y are not shifted. Zero-radius arcs (A 0 0 ...) are rejected. Image src: data URL or a path in the document folder; export also allows cwd, --asset-root, LOCAL_DESIGN_ASSET_ROOTS.`,
    inputSchema: {
      path: z.string(),
      parentId: z.string().optional(),
      nodes: z.array(addNodeShape).min(1),
    },
  },
  async ({ path: filePath, parentId, nodes }) => {
    try {
      return ok(await addNodesOp(filePath, nodes, parentId));
    } catch (error) {
      return fail(error);
    }
  },
);

server.registerTool(
  "update_nodes",
  {
    title: "Update nodes",
    description: `Patch one or more nodes by id. Returns {nodes, warnings}; group nodes include childIds, not nested children. Cannot change type (error). ${COORDINATE_SYSTEM} Patch keys include x, y, width, height, rotation, pivotX, pivotY, scaleX, scaleY, opacity, blendMode, seam, role, fill, stroke, strokeWidth, strokeAlign (inside|center|outside), strokeLineJoin, strokeLineCap, effects, outline, clip, d, src, content, and type-specific fields. Patching path d or line x1/y1/x2/y2 recomputes width/height unless those keys are also set. Outlined groups whose body is role:"decor" warn because decor gets no outline.`,
    inputSchema: {
      path: z.string(),
      updates: z.array(z.object({ id: z.string(), patch: z.record(z.unknown()) })).min(1),
    },
  },
  async ({ path: filePath, updates }) => {
    try {
      return ok(await updateNodesOp(filePath, updates));
    } catch (error) {
      return fail(error);
    }
  },
);

server.registerTool(
  "delete_nodes",
  {
    title: "Delete nodes",
    description: "Delete nodes by id.",
    inputSchema: { path: z.string(), ids: z.array(z.string()).min(1) },
  },
  async ({ path: filePath, ids }) => {
    try {
      return ok(await deleteNodesOp(filePath, ids));
    } catch (error) {
      return fail(error);
    }
  },
);

server.registerTool(
  "group_nodes",
  {
    title: "Group nodes",
    description: "Group nodes that share a parent into a group node. Set rotation/scaleX/scaleY/outline/clip on the group afterwards.",
    inputSchema: { path: z.string(), ids: z.array(z.string()).min(1) },
  },
  async ({ path: filePath, ids }) => {
    try {
      return ok(await groupNodesOp(filePath, ids));
    } catch (error) {
      return fail(error);
    }
  },
);

server.registerTool(
  "ungroup_node",
  {
    title: "Ungroup node",
    description: "Replace a group with its children.",
    inputSchema: { path: z.string(), groupId: z.string() },
  },
  async ({ path: filePath, groupId }) => {
    try {
      return ok(await ungroupNodeOp(filePath, groupId));
    } catch (error) {
      return fail(error);
    }
  },
);

server.registerTool(
  "duplicate_nodes",
  {
    title: "Duplicate nodes",
    description: "Deep-copy nodes (new ids) and offset them in parent space. Default offset is 24,24.",
    inputSchema: {
      path: z.string(),
      ids: z.array(z.string()).min(1),
      dx: z.number().optional(),
      dy: z.number().optional(),
    },
  },
  async ({ path: filePath, ids, dx, dy }) => {
    try {
      return ok(await duplicateNodesOp(filePath, ids, { x: dx, y: dy }));
    } catch (error) {
      return fail(error);
    }
  },
);

server.registerTool(
  "boolean_op",
  {
    title: "Boolean operation",
    description:
      "Combine sibling shapes into one path: union, subtract (first minus the rest), intersect, or exclude. Operands must share a parent. The first id keeps its fill/gradient, opacity, and z-index. Optional radius rounds each corner in place and fits the result back to the original outer bounds (does not merge nearby teeth or shrink the icon).",
    inputSchema: {
      path: z.string(),
      ids: z.array(z.string()).min(1),
      op: z.enum(["union", "subtract", "intersect", "exclude"]),
      radius: z.number().optional(),
    },
  },
  async ({ path: filePath, ids, op, radius }) => {
    try {
      return ok(await booleanNodesOp(filePath, ids, op as BooleanOp, radius ?? 0));
    } catch (error) {
      return fail(error);
    }
  },
);

server.registerTool(
  "reorder_nodes",
  {
    title: "Reorder nodes",
    description:
      "Change z-order of sibling nodes. forward/backward move one step; front/back send to the top or bottom of the parent; index inserts at a 0-based sibling index.",
    inputSchema: {
      path: z.string(),
      ids: z.array(z.string()).min(1),
      to: z.enum(["forward", "backward", "front", "back", "index"]),
      index: z.number().optional(),
    },
  },
  async ({ path: filePath, ids, to, index }) => {
    try {
      const action: ReorderAction =
        to === "index" ? { to: "index", index: index ?? 0 } : { to };
      return ok(await reorderNodesOp(filePath, ids, action));
    } catch (error) {
      return fail(error);
    }
  },
);

server.registerTool(
  "add_frame",
  {
    title: "Add frame",
    description:
      "Add a frame (artboard) to the first page. Set width, height, and fill (null = transparent). Defaults are 800x600 and #ffffff if omitted.",
    inputSchema: {
      path: z.string(),
      name: z.string().optional(),
      x: z.number().optional(),
      y: z.number().optional(),
      width: z.number().optional(),
      height: z.number().optional(),
      fill: z.string().nullable().optional(),
    },
  },
  async ({ path: filePath, name, x, y, width, height, fill }) => {
    try {
      return ok(await addFrameOp(filePath, { name, x, y, width, height, fill }));
    } catch (error) {
      return fail(error);
    }
  },
);

server.registerTool(
  "update_frame",
  {
    title: "Update frame",
    description: "Patch a frame's name, position, width, height, or fill (null = transparent background).",
    inputSchema: {
      path: z.string(),
      frameId: z.string(),
      name: z.string().optional(),
      x: z.number().optional(),
      y: z.number().optional(),
      width: z.number().optional(),
      height: z.number().optional(),
      fill: z.string().nullable().optional(),
    },
  },
  async ({ path: filePath, frameId, name, x, y, width, height, fill }) => {
    try {
      const patch: Record<string, unknown> = {};
      if (name !== undefined) patch.name = name;
      if (x !== undefined) patch.x = x;
      if (y !== undefined) patch.y = y;
      if (width !== undefined) patch.width = width;
      if (height !== undefined) patch.height = height;
      if (fill !== undefined) patch.fill = fill;
      return ok(await updateFrameOp(filePath, frameId, patch));
    } catch (error) {
      return fail(error);
    }
  },
);

server.registerTool(
  "export_png",
  {
    title: "Export PNG",
    description:
      "Export a frame or selection to PNG. Response includes warnings if content is within ~4% of the frame edge or off-center. Image src may be a data URL, a path in the document folder, the working directory, LOCAL_DESIGN_ASSET_ROOTS, or assetRoots. The editor HTTP route still only serves the document folder.",
    inputSchema: {
      path: z.string(),
      outPath: z.string(),
      frameId: z.string().optional(),
      nodeIds: z.array(z.string()).optional(),
      scale: z.number().optional(),
      transparent: z.boolean().optional(),
      assetRoots: z.array(z.string()).optional(),
    },
  },
  async ({ path: filePath, outPath, frameId, nodeIds, scale, transparent, assetRoots }) => {
    try {
      return ok(await exportPngOp(filePath, outPath, { frameId, nodeIds, scale, transparent, assetRoots }));
    } catch (error) {
      return fail(error);
    }
  },
);

server.registerTool(
  "export_svg",
  {
    title: "Export SVG",
    description:
      "Export a frame or selection to SVG. Response includes warnings if content is within ~4% of the frame edge or off-center. Images are embedded. Paths may be in the document folder, the working directory, LOCAL_DESIGN_ASSET_ROOTS, or assetRoots.",
    inputSchema: {
      path: z.string(),
      outPath: z.string(),
      frameId: z.string().optional(),
      nodeIds: z.array(z.string()).optional(),
      transparent: z.boolean().optional(),
      assetRoots: z.array(z.string()).optional(),
    },
  },
  async ({ path: filePath, outPath, frameId, nodeIds, transparent, assetRoots }) => {
    try {
      return ok(await exportSvgOp(filePath, outPath, { frameId, nodeIds, transparent, assetRoots }));
    } catch (error) {
      return fail(error);
    }
  },
);

server.registerTool(
  "export_all",
  {
    title: "Export all frames",
    description:
      "Batch-export frames to a folder. formats defaults to png; scales defaults to [1]. pattern tokens: {name} {id} {scale} {ext} {index}. Default pattern is {name}@{scale}x.{ext}. SVG is written once per frame (scale 1). Response includes layout warnings when content is near the frame edge or off-center.",
    inputSchema: {
      path: z.string(),
      outDir: z.string(),
      formats: z.array(z.enum(["png", "svg"])).optional(),
      scales: z.array(z.number()).optional(),
      frameIds: z.array(z.string()).optional(),
      pattern: z.string().optional(),
      transparent: z.boolean().optional(),
      assetRoots: z.array(z.string()).optional(),
    },
  },
  async ({ path: filePath, outDir, formats, scales, frameIds, pattern, transparent, assetRoots }) => {
    try {
      return ok(
        await exportAllOp(filePath, { outDir, formats, scales, frameIds, pattern, transparent, assetRoots }),
      );
    } catch (error) {
      return fail(error);
    }
  },
);

const transport = new StdioServerTransport();
await server.connect(transport);
