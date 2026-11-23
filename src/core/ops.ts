import { writeFile } from "node:fs/promises";
import path from "node:path";
import { DEFAULTS } from "../constants.js";
import {
  addFrame as addFrameToDoc,
  addNodes as addNodesToDoc,
  booleanNodes as booleanNodesInDoc,
  createEmptyDocument,
  deleteNodes as deleteNodesFromDoc,
  duplicateNodes as duplicateNodesInDoc,
  findNode,
  firstFrame,
  groupNodes as groupNodesInDoc,
  listFrames as listFramesInDoc,
  listNodes as listNodesInDoc,
  requireFrame,
  reorderNodes as reorderNodesInDoc,
  ungroupNode as ungroupNodeInDoc,
  updateFrame as updateFrameInDoc,
  updateNodes as updateNodesInDoc,
} from "./document.js";
import { exportAllFrames } from "./export-batch.js";
import { embedFrameImages } from "./images.js";
import { loadDocumentFile, resolveDocumentPath, saveDocumentFile } from "./io.js";
import { exportFramePng, writePngFile } from "./png.js";
import { parseDocument } from "./schema.js";
import { frameToSvg } from "./svg.js";
import { collectNodeWarnings, layoutWarnings } from "./warnings.js";
import type {
  AddNodeInput,
  BatchExportOptions,
  BooleanOp,
  CreateDocumentOptions,
  DesignDocument,
  DesignNode,
  Frame,
  FrameInput,
  ReorderAction,
} from "./types.js";

export async function createDocumentFile(
  filePath: string,
  name?: string,
  frame?: FrameInput | false,
): Promise<DesignDocument> {
  const resolved = resolveDocumentPath(filePath);
  const options: CreateDocumentOptions = {
    name: name ?? (path.basename(resolved, ".design.json") || DEFAULTS.untitled),
    frame,
  };
  const doc = createEmptyDocument(options);
  await saveDocumentFile(resolved, doc);
  return doc;
}

export async function openDocumentFile(filePath: string): Promise<DesignDocument> {
  return loadDocumentFile(resolveDocumentPath(filePath));
}

export async function saveDocument(filePath: string, doc: DesignDocument): Promise<void> {
  parseDocument(doc);
  await saveDocumentFile(resolveDocumentPath(filePath), doc);
}

export async function withDocument<T>(
  filePath: string,
  mutator: (doc: DesignDocument) => { document: DesignDocument; result: T },
): Promise<T> {
  const resolved = resolveDocumentPath(filePath);
  const doc = await loadDocumentFile(resolved);
  const { document, result } = mutator(doc);
  parseDocument(document);
  await saveDocumentFile(resolved, document);
  return result;
}

export async function listFramesOp(filePath: string) {
  const doc = await openDocumentFile(filePath);
  return listFramesInDoc(doc).map(({ pageId, frame }) => ({
    pageId,
    id: frame.id,
    name: frame.name,
    width: frame.width,
    height: frame.height,
    fill: frame.fill,
  }));
}

export async function listNodesOp(filePath: string, frameId?: string) {
  const doc = await openDocumentFile(filePath);
  return listNodesInDoc(doc, frameId).map(summarizeNode);
}

export async function getNodeOp(filePath: string, nodeId: string) {
  const doc = await openDocumentFile(filePath);
  const node = findNode(doc, nodeId);
  if (!node) throw new Error(`Node not found: ${nodeId}`);
  return node;
}

function presentNode(node: DesignNode, nestChildren = false): { id: string } & Record<string, unknown> {
  if (node.type === "group") {
    const { children, ...rest } = node;
    return {
      ...rest,
      childIds: children.map((child) => child.id),
      childCount: children.length,
      ...(nestChildren ? { children: children.map((child) => presentNode(child, true)) } : {}),
    };
  }
  return { ...node };
}

export async function addNodesOp(filePath: string, nodes: AddNodeInput[], parentId?: string) {
  return withDocument(filePath, (doc) => {
    const { document, nodes: created } = addNodesToDoc(doc, nodes, parentId);
    return {
      document,
      result: { nodes: created.map((node) => presentNode(node, true)), warnings: collectNodeWarnings(created) },
    };
  });
}

export async function updateNodesOp(
  filePath: string,
  updates: Array<{ id: string; patch: Record<string, unknown> }>,
) {
  return withDocument(filePath, (doc) => {
    const document = updateNodesInDoc(doc, updates);
    const nodes = updates
      .map((item) => findNode(document, item.id))
      .filter((node): node is DesignNode => Boolean(node));
    return {
      document,
      result: { nodes: nodes.map((node) => presentNode(node)), warnings: collectNodeWarnings(nodes) },
    };
  });
}

export async function deleteNodesOp(filePath: string, ids: string[]) {
  return withDocument(filePath, (doc) => ({
    document: deleteNodesFromDoc(doc, ids),
    result: { deleted: ids },
  }));
}

export async function groupNodesOp(filePath: string, ids: string[]) {
  return withDocument(filePath, (doc) => {
    const { document, group } = groupNodesInDoc(doc, ids);
    return { document, result: group };
  });
}

export async function ungroupNodeOp(filePath: string, groupId: string) {
  return withDocument(filePath, (doc) => ({
    document: ungroupNodeInDoc(doc, groupId),
    result: { ungrouped: groupId },
  }));
}

export async function addFrameOp(filePath: string, nameOrInput?: string | FrameInput) {
  return withDocument(filePath, (doc) => {
    const { document, frame } = addFrameToDoc(doc, nameOrInput);
    return { document, result: frame };
  });
}

export async function updateFrameOp(
  filePath: string,
  frameId: string,
  patch: Partial<Pick<Frame, "name" | "x" | "y" | "width" | "height" | "fill">>,
) {
  return withDocument(filePath, (doc) => {
    const document = updateFrameInDoc(doc, frameId, patch);
    return { document, result: requireFrame(document, frameId) };
  });
}

export async function duplicateNodesOp(
  filePath: string,
  ids: string[],
  offset?: { x?: number; y?: number },
) {
  return withDocument(filePath, (doc) => {
    const { document, nodes } = duplicateNodesInDoc(doc, ids, offset);
    return { document, result: nodes };
  });
}

export async function booleanNodesOp(filePath: string, ids: string[], op: BooleanOp, radius = 0) {
  return withDocument(filePath, (doc) => {
    const { document, node } = booleanNodesInDoc(doc, ids, op, radius);
    return { document, result: node };
  });
}

export async function reorderNodesOp(filePath: string, ids: string[], action: ReorderAction) {
  return withDocument(filePath, (doc) => {
    const document = reorderNodesInDoc(doc, ids, action);
    return { document, result: ids.map((id) => findNode(document, id)) };
  });
}

async function preparedFrame(filePath: string, frameId?: string, extraRoots: string[] = []) {
  const resolved = resolveDocumentPath(filePath);
  const doc = await openDocumentFile(resolved);
  const frame = requireFrame(doc, frameId);
  return { doc, frame: await embedFrameImages(frame, resolved, extraRoots), resolved };
}

export async function exportSvgOp(
  filePath: string,
  outPath: string,
  options: { frameId?: string; nodeIds?: string[]; transparent?: boolean; assetRoots?: string[] } = {},
) {
  const { frame } = await preparedFrame(filePath, options.frameId, options.assetRoots);
  const svg = frameToSvg(frame, {
    selectionOnly: options.nodeIds,
    transparent: options.transparent,
  });
  await writeFile(resolveDocumentPath(outPath), svg, "utf8");
  return {
    outPath: resolveDocumentPath(outPath),
    bytes: Buffer.byteLength(svg),
    warnings: layoutWarnings(frame),
  };
}

export async function exportPngOp(
  filePath: string,
  outPath: string,
  options: { frameId?: string; nodeIds?: string[]; scale?: number; transparent?: boolean; assetRoots?: string[] } = {},
) {
  const { frame } = await preparedFrame(filePath, options.frameId, options.assetRoots);
  const scale = options.scale ?? 1;
  const png = exportFramePng(frame, {
    nodeIds: options.nodeIds,
    scale,
    transparent: options.transparent,
  });
  await writePngFile(resolveDocumentPath(outPath), png);
  return {
    outPath: resolveDocumentPath(outPath),
    width: Math.round(frame.width * scale),
    height: Math.round(frame.height * scale),
    scale,
    warnings: layoutWarnings(frame),
  };
}

export async function exportAllOp(filePath: string, options: BatchExportOptions) {
  const resolved = resolveDocumentPath(filePath);
  const doc = await openDocumentFile(resolved);
  return exportAllFrames(doc, { ...options, documentPath: resolved });
}

export function getDefaultExportSize(frame: Frame, scale = 1) {
  return {
    width: Math.round(frame.width * scale),
    height: Math.round(frame.height * scale),
  };
}

export function summarizeNode(node: DesignNode) {
  return {
    id: node.id,
    name: node.name,
    type: node.type,
    x: node.x,
    y: node.y,
    width: node.width,
    height: node.height,
    rotation: node.rotation,
    scaleX: node.scaleX,
    scaleY: node.scaleY,
    visible: node.visible,
    locked: node.locked,
  };
}

export { firstFrame, DEFAULTS };
