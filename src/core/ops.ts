import { writeFile } from "node:fs/promises";
import path from "node:path";
import { DEFAULTS } from "../constants.js";
import {
  addFrame as addFrameToDoc,
  addNodes as addNodesToDoc,
  createEmptyDocument,
  deleteNodes as deleteNodesFromDoc,
  findNode,
  firstFrame,
  groupNodes as groupNodesInDoc,
  listFrames as listFramesInDoc,
  listNodes as listNodesInDoc,
  requireFrame,
  ungroupNode as ungroupNodeInDoc,
  updateNodes as updateNodesInDoc,
} from "./document.js";
import { loadDocumentFile, resolveDocumentPath, saveDocumentFile } from "./io.js";
import { exportDocumentPng, writePngFile } from "./png.js";
import { parseDocument } from "./schema.js";
import { documentFrameToSvg } from "./svg.js";
import type { AddNodeInput, DesignDocument, DesignNode, Frame } from "./types.js";

export async function createDocumentFile(filePath: string, name?: string): Promise<DesignDocument> {
  const resolved = resolveDocumentPath(filePath);
  const doc = createEmptyDocument(name ?? (path.basename(resolved, ".design.json") || DEFAULTS.untitled));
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

export async function addNodesOp(filePath: string, nodes: AddNodeInput[], parentId?: string) {
  return withDocument(filePath, (doc) => {
    const { document, nodes: created } = addNodesToDoc(doc, nodes, parentId);
    return { document, result: created };
  });
}

export async function updateNodesOp(
  filePath: string,
  updates: Array<{ id: string; patch: Record<string, unknown> }>,
) {
  return withDocument(filePath, (doc) => {
    const document = updateNodesInDoc(doc, updates);
    return { document, result: updates.map((item) => findNode(document, item.id)) };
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

export async function addFrameOp(filePath: string, name?: string) {
  return withDocument(filePath, (doc) => {
    const { document, frame } = addFrameToDoc(doc, name);
    return { document, result: frame };
  });
}

export async function exportSvgOp(
  filePath: string,
  outPath: string,
  options: { frameId?: string; nodeIds?: string[]; transparent?: boolean } = {},
) {
  const doc = await openDocumentFile(filePath);
  const svg = documentFrameToSvg(doc, {
    frameId: options.frameId,
    selectionOnly: options.nodeIds,
    transparent: options.transparent,
  });
  await writeFile(resolveDocumentPath(outPath), svg, "utf8");
  return { outPath: resolveDocumentPath(outPath), bytes: Buffer.byteLength(svg) };
}

export async function exportPngOp(
  filePath: string,
  outPath: string,
  options: { frameId?: string; nodeIds?: string[]; scale?: number; transparent?: boolean } = {},
) {
  const doc = await openDocumentFile(filePath);
  const frame = requireFrame(doc, options.frameId);
  const scale = options.scale ?? 1;
  const png = exportDocumentPng(doc, options);
  await writePngFile(resolveDocumentPath(outPath), png);
  return {
    outPath: resolveDocumentPath(outPath),
    width: Math.round(frame.width * scale),
    height: Math.round(frame.height * scale),
    scale,
  };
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
    visible: node.visible,
    locked: node.locked,
  };
}

export { firstFrame, DEFAULTS };
