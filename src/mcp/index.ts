#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { TOOL_NAME, TOOL_VERSION } from "../constants.js";
import {
  addFrameOp,
  addNodesOp,
  createDocumentFile,
  deleteNodesOp,
  exportPngOp,
  exportSvgOp,
  getNodeOp,
  groupNodesOp,
  listFramesOp,
  listNodesOp,
  openDocumentFile,
  ungroupNodeOp,
  updateNodesOp,
} from "../core/ops.js";
import type { AddNodeInput } from "../core/types.js";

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

const addNodeShape = z
  .object({
    type: z.enum(["rect", "ellipse", "line", "path", "text", "image", "group"]),
    parentId: z.string().optional(),
    name: z.string().optional(),
    x: z.number().optional(),
    y: z.number().optional(),
    width: z.number().optional(),
    height: z.number().optional(),
    rotation: z.number().optional(),
    opacity: z.number().optional(),
    visible: z.boolean().optional(),
    locked: z.boolean().optional(),
    fill: z.string().nullable().optional(),
    stroke: z.string().nullable().optional(),
    strokeWidth: z.number().optional(),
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
  })
  .passthrough();

const server = new McpServer({ name: TOOL_NAME, version: TOOL_VERSION });

server.registerTool(
  "create_document",
  {
    title: "Create document",
    description: "Create a new local-design JSON document on disk.",
    inputSchema: { path: z.string(), name: z.string().optional() },
  },
  async ({ path: filePath, name }) => {
    try {
      const doc = await createDocumentFile(filePath, name);
      return ok({ path: filePath, name: doc.name, revision: doc.revision, pages: doc.pages.length });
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
    description: "Add one or more nodes to a frame or group.",
    inputSchema: {
      path: z.string(),
      parentId: z.string().optional(),
      nodes: z.array(addNodeShape).min(1),
    },
  },
  async ({ path: filePath, parentId, nodes }) => {
    try {
      return ok(await addNodesOp(filePath, nodes as AddNodeInput[], parentId));
    } catch (error) {
      return fail(error);
    }
  },
);

server.registerTool(
  "update_nodes",
  {
    title: "Update nodes",
    description: "Patch one or more nodes by id.",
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
    description: "Group nodes that share a parent into a group node.",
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
  "add_frame",
  {
    title: "Add frame",
    description: "Add a frame (artboard) to the first page.",
    inputSchema: { path: z.string(), name: z.string().optional() },
  },
  async ({ path: filePath, name }) => {
    try {
      return ok(await addFrameOp(filePath, name));
    } catch (error) {
      return fail(error);
    }
  },
);

server.registerTool(
  "export_png",
  {
    title: "Export PNG",
    description: "Export a frame or selection to PNG.",
    inputSchema: {
      path: z.string(),
      outPath: z.string(),
      frameId: z.string().optional(),
      nodeIds: z.array(z.string()).optional(),
      scale: z.number().optional(),
      transparent: z.boolean().optional(),
    },
  },
  async ({ path: filePath, outPath, frameId, nodeIds, scale, transparent }) => {
    try {
      return ok(await exportPngOp(filePath, outPath, { frameId, nodeIds, scale, transparent }));
    } catch (error) {
      return fail(error);
    }
  },
);

server.registerTool(
  "export_svg",
  {
    title: "Export SVG",
    description: "Export a frame or selection to SVG.",
    inputSchema: {
      path: z.string(),
      outPath: z.string(),
      frameId: z.string().optional(),
      nodeIds: z.array(z.string()).optional(),
      transparent: z.boolean().optional(),
    },
  },
  async ({ path: filePath, outPath, frameId, nodeIds, transparent }) => {
    try {
      return ok(await exportSvgOp(filePath, outPath, { frameId, nodeIds, transparent }));
    } catch (error) {
      return fail(error);
    }
  },
);

const transport = new StdioServerTransport();
await server.connect(transport);
