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
  findNodeLocation,
  firstFrame,
  groupNodes as groupNodesInDoc,
  listFrames as listFramesInDoc,
  listNodes as listNodesInDoc,
  requireFrame,
  reorderNodes as reorderNodesInDoc,
  setStyle,
  ungroupNode as ungroupNodeInDoc,
  updateFrame as updateFrameInDoc,
  updateNodes as updateNodesInDoc,
} from "./document.js";
import {
  alignNodes as alignNodesInDoc,
  distributeNodes as distributeNodesInDoc,
  type AlignRelativeTo,
  type AlignTo,
  type DistributeAxis,
} from "./align.js";
import { collectEditIds, nodeRef, parentIdOf, summarizeEdit, type EditResult } from "./edit-response.js";
import { rejectNestedPlacements, resolvePlacements, splitPlacements } from "./placement.js";
import { exportAllFrames } from "./export-batch.js";
import { unchangedSincePrevious } from "./export-hash.js";
import { DEFAULT_EXPORT_SIZE } from "./export-size.js";
import { assertWritableFiles } from "./export-write.js";
import { prepareFrameForExport } from "./export-prepare.js";
import { syncDocument } from "./components.js";
import { STYLE_KINDS } from "./keys.js";
import { styleUsage } from "./style.js";
import { documentFontFiles, refreshDocumentTextMetrics } from "./text-measure.js";
import { loadDocumentFile, resolveDocumentPath, resolveNewDocumentPath, saveDocumentFile, writeFiles } from "./io.js";
import { hasPaint } from "./paint.js";
import { exportFramePngResult } from "./png.js";
import { parseDocument } from "./schema.js";
import { frameToSvg } from "./svg.js";
import { presetSize, presetSizes, resolveCreateFrame } from "./templates.js";
import { collectNodeWarnings, seamNoEffectWarning } from "./warnings.js";
import { exportWarnings } from "./text-warnings.js";
import {
  previewVectorizeOp as runPreviewVectorize,
  vectorizeImageOp as runVectorizeImage,
  type VectorizeOptions,
} from "./vectorize.js";
import type {
  AddNodeInput,
  BatchExportOptions,
  BooleanOp,
  CreateDocumentOptions,
  DesignDocument,
  DesignNode,
  DesignWarning,
  Frame,
  FrameInput,
  PlacedNodeInput,
  ReorderAction,
  ReturnMode,
  StylePatch,
} from "./types.js";

export async function createDocumentFile(
  filePath: string,
  name?: string,
  frame?: FrameInput | false,
  template?: string,
): Promise<{ path: string; document: DesignDocument }> {
  const resolved = resolveNewDocumentPath(filePath);
  const document = newDocument(resolved, name, frame, template);
  await saveDocumentFile(resolved, document);
  return { path: resolved, document };
}

/** The document create_document would write to `resolved` (name defaults to the file name). */
export function newDocument(resolved: string, name?: string, frame?: FrameInput | false, template?: string): DesignDocument {
  const options: CreateDocumentOptions = {
    name: name ?? (path.basename(resolved, ".design.json") || DEFAULTS.untitled),
    frame: resolveCreateFrame(template, frame),
  };
  return createEmptyDocument(options);
}

export async function openDocumentFile(filePath: string): Promise<DesignDocument> {
  return loadDocumentFile(resolveDocumentPath(filePath));
}

/** Measures text in place so responses and placements see real glyph boxes. */
export type Measure = (doc: DesignDocument) => void;

/** A document edit with no file I/O: file ops and `create_design` both run these. */
export type Edit<T> = (doc: DesignDocument, measure: Measure) => { document: DesignDocument; result: T };

function edit<T>(fn: Edit<T>): Edit<T> {
  return fn;
}

export function textMeasure(fontFiles: string[]): Measure {
  return (target) => {
    refreshDocumentTextMetrics(target, fontFiles);
  };
}

/** Run one edit on a document: measured before and after (align reads text boxes), then validated. */
export function runEdit<T>(doc: DesignDocument, measure: Measure, change: Edit<T>): { document: DesignDocument; result: T } {
  measure(doc);
  const out = change(doc, measure);
  measure(out.document);
  parseDocument(out.document);
  return out;
}

async function withDocument<T>(filePath: string, change: Edit<T>): Promise<T> {
  const resolved = resolveDocumentPath(filePath);
  const doc = await loadDocumentFile(resolved);
  const { document, result } = runEdit(doc, textMeasure(await documentFontFiles(resolved)), change);
  await saveDocumentFile(resolved, document);
  return result;
}

export function setStyleEdit(patch: StylePatch) {
  return edit((doc) => {
    const { document, changed } = setStyle(doc, patch);
    return { document, result: { style: document.style ?? {}, changed } };
  });
}

export async function setStyleOp(filePath: string, patch: StylePatch) {
  return withDocument(filePath, setStyleEdit(patch));
}

/** Tokens with the ids of nodes that use each, plus bindings to tokens that do not exist. */
export async function getStyleOp(filePath: string) {
  const doc = await openDocumentFile(filePath);
  const style = doc.style ?? {};
  const usage = styleUsage(doc);
  const out: Record<string, Record<string, unknown>> = {};
  const missing: Record<string, Record<string, string[]>> = {};
  for (const kind of STYLE_KINDS) {
    const tokens: Record<string, unknown> = style[kind] ?? {};
    out[kind] = Object.fromEntries(
      Object.entries(tokens).map(([name, value]) => [
        name,
        { ...(typeof value === "string" ? { value } : (value as object)), nodes: usage[kind][name] ?? [] },
      ]),
    );
    const dangling = Object.entries(usage[kind]).filter(([name]) => !Object.hasOwn(tokens, name));
    if (dangling.length) missing[kind] = Object.fromEntries(dangling);
  }
  return Object.keys(missing).length ? { ...out, missing } : out;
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

export async function getNodeOp(filePath: string, id: string) {
  const doc = await openDocumentFile(filePath);
  const node = findNode(doc, id);
  if (!node) throw new Error(`Node not found: ${id}`);
  return node;
}

function defaultParentId(doc: DesignDocument, parentId?: string): string {
  if (!parentId) return firstFrame(doc).id;
  return parentId;
}

function locationParentId(doc: DesignDocument, nodeId: string): string {
  const location = findNodeLocation(doc, nodeId);
  if (!location) throw new Error(`Node not found: ${nodeId}`);
  return parentIdOf(location.parent);
}

function outlinedDetailAncestor(doc: DesignDocument, nodeId: string): boolean {
  const location = findNodeLocation(doc, nodeId);
  if (!location) return false;
  return location.ancestors.some((ancestor) => {
    if (ancestor.type !== "group" || !ancestor.outline) return false;
    return Boolean(ancestor.outline.detail) && hasPaint(ancestor.outline.stroke) && ancestor.outline.strokeWidth > 0;
  });
}

function seamPatchWarnings(
  doc: DesignDocument,
  updates: Array<{ id: string; patch: Record<string, unknown> }>,
): DesignWarning[] {
  const out: DesignWarning[] = [];
  for (const update of updates) {
    if (!Object.hasOwn(update.patch, "seam")) continue;
    if (!outlinedDetailAncestor(doc, update.id)) out.push(seamNoEffectWarning(update.id));
  }
  return out;
}

/** Copy of `input` with fixed-width text that has no width added as auto-width (listed in `deferred`). */
function deferUnsizedFixedWidth(input: AddNodeInput, deferred: Set<AddNodeInput>): AddNodeInput {
  const copy = { ...input, ...(input.children ? { children: input.children.map((child) => deferUnsizedFixedWidth(child, deferred)) } : {}) };
  if (copy.type === "text" && copy.textAutoResize === "fixed-width" && copy.width === undefined) {
    delete copy.textAutoResize;
    deferred.add(copy);
  }
  return copy;
}

function deferredIds(inputs: AddNodeInput[], nodes: DesignNode[], deferred: Set<AddNodeInput>, out: string[] = []): string[] {
  inputs.forEach((input, index) => {
    const node = nodes[index];
    if (!node) return;
    if (deferred.has(input)) out.push(node.id);
    if (input.children && node.type === "group") deferredIds(input.children, node.children, deferred, out);
  });
  return out;
}

export function addNodesEdit(nodes: PlacedNodeInput[], parentId?: string, returnMode: ReturnMode = "ids") {
  return edit((doc, measure) => {
    const parent = defaultParentId(doc, parentId);
    for (const node of nodes) rejectNestedPlacements(node.children);
    const split = nodes.map((node) => splitPlacements(node));
    // 仮: fixed-width text without a width wraps at the width it measures as auto-width.
    const deferred = new Set<AddNodeInput>();
    const inputs = split.map((item) => deferUnsizedFixedWidth(item.rest as AddNodeInput, deferred));
    const added = addNodesToDoc(doc, inputs, parentId);
    const placements = split.flatMap((item, index) => item.placements(added.nodes[index].id));
    measure(added.document);
    const fixIds = deferredIds(inputs, added.nodes, deferred);
    let sized = added.document;
    if (fixIds.length) {
      sized = updateNodesInDoc(sized, fixIds.map((id) => ({ id, patch: { textAutoResize: "fixed-width" } })));
      measure(sized);
    }
    const document = placements.length
      ? resolvePlacements(sized, placements, new Set(added.nodes.map((node) => node.id)))
      : sized;
    const created = added.nodes.map((node) => findNode(document, node.id) ?? node);
    return {
      document,
      result: summarizeEdit(created, parent, collectNodeWarnings(created), returnMode),
    };
  });
}

export async function addNodesOp(filePath: string, nodes: PlacedNodeInput[], parentId?: string, returnMode: ReturnMode = "ids") {
  return withDocument(filePath, addNodesEdit(nodes, parentId, returnMode));
}

/** `{id, patch}`, or `{id, ...keys}` when patch is left out. */
export type NodeUpdate = { id: string; patch?: Record<string, unknown> } & Record<string, unknown>;

function normalizeUpdate({ id, patch, ...flat }: NodeUpdate): { id: string; patch: Record<string, unknown> } {
  if (patch === undefined) return { id, patch: flat };
  const extra = Object.keys(flat);
  if (extra.length) throw new Error(`Update ${id}: put ${extra.join(", ")} inside patch, or leave patch out`);
  return { id, patch };
}

export function updateNodesEdit(updates: NodeUpdate[], returnMode: ReturnMode = "ids") {
  return edit((doc, measure) => {
    const split = updates.map(normalizeUpdate).map(({ id, patch }) => ({ id, ...splitPlacements(patch) }));
    const patches = split.map(({ id, rest }) => ({ id, patch: rest }));
    const updated = updateNodesInDoc(doc, patches);
    measure(updated);
    const placements = split.flatMap((item) => item.placements(item.id));
    const document = placements.length ? resolvePlacements(updated, placements) : updated;
    const nodes = patches
      .map((item) => findNode(document, item.id))
      .filter((node): node is DesignNode => Boolean(node));
    const ids = nodes.map((node) => nodeRef(node, locationParentId(document, node.id)));
    const warnings = [...collectNodeWarnings(nodes), ...seamPatchWarnings(document, patches)];
    const result: EditResult = returnMode === "full" ? { ids, warnings, nodes } : { ids, warnings };
    return { document, result };
  });
}

export async function updateNodesOp(filePath: string, updates: NodeUpdate[], returnMode: ReturnMode = "ids") {
  return withDocument(filePath, updateNodesEdit(updates, returnMode));
}

export function deleteNodesEdit(ids: string[], returnMode: ReturnMode = "ids") {
  return edit((doc) => {
    const nodes = ids.map((id) => {
      const node = findNode(doc, id);
      if (!node) throw new Error(`Node not found: ${id}`);
      return node;
    });
    const seen = new Set<string>();
    const refs = ids.flatMap((id) => collectEditIds([findNode(doc, id)!], locationParentId(doc, id))).filter((ref) => {
      if (seen.has(ref.id)) return false;
      seen.add(ref.id);
      return true;
    });
    const document = deleteNodesFromDoc(doc, ids);
    const result: EditResult =
      returnMode === "full" ? { ids: refs, warnings: [], nodes } : { ids: refs, warnings: [] };
    return { document, result };
  });
}

export async function deleteNodesOp(filePath: string, ids: string[], returnMode: ReturnMode = "ids") {
  return withDocument(filePath, deleteNodesEdit(ids, returnMode));
}

export function groupNodesEdit(ids: string[], returnMode: ReturnMode = "ids") {
  return edit((doc) => {
    const parent = locationParentId(doc, ids[0]);
    const { document, group } = groupNodesInDoc(doc, ids);
    return {
      document,
      result: summarizeEdit([group], parent, collectNodeWarnings([group]), returnMode),
    };
  });
}

export async function groupNodesOp(filePath: string, ids: string[], returnMode: ReturnMode = "ids") {
  return withDocument(filePath, groupNodesEdit(ids, returnMode));
}

export function ungroupNodeEdit(id: string, returnMode: ReturnMode = "ids") {
  return edit((doc) => {
    const location = findNodeLocation(doc, id);
    if (!location) throw new Error(`Node not found: ${id}`);
    if (location.node.type !== "group") throw new Error(`Node is not a group: ${id}`);
    const parent = parentIdOf(location.parent);
    const children = location.node.children;
    const document = ungroupNodeInDoc(doc, id);
    const restored = children.map((child) => findNode(document, child.id)).filter((node): node is DesignNode => Boolean(node));
    return { document, result: summarizeEdit(restored, parent, [], returnMode) };
  });
}

export async function ungroupNodeOp(filePath: string, id: string, returnMode: ReturnMode = "ids") {
  return withDocument(filePath, ungroupNodeEdit(id, returnMode));
}

export function addFrameEdit(nameOrInput?: string | FrameInput) {
  return edit((doc) => {
    const { document, frame } = addFrameToDoc(doc, nameOrInput);
    return { document, result: frame };
  });
}

export async function addFrameOp(filePath: string, nameOrInput?: string | FrameInput) {
  return withDocument(filePath, addFrameEdit(nameOrInput));
}

type FramePatch = Partial<Pick<Frame, "name" | "x" | "y" | "width" | "height" | "fill" | "adjust" | "vignette">>;

export function updateFrameEdit(id: string, patch: FramePatch) {
  return edit((doc) => {
    const document = updateFrameInDoc(doc, id, patch);
    return { document, result: requireFrame(document, id) };
  });
}

export async function updateFrameOp(filePath: string, id: string, patch: FramePatch) {
  return withDocument(filePath, updateFrameEdit(id, patch));
}

export function duplicateNodesEdit(
  ids: string[],
  offset?: { x?: number; y?: number },
  returnMode: ReturnMode = "ids",
) {
  return edit((doc) => {
    const { document, nodes } = duplicateNodesInDoc(doc, ids, offset);
    const idsOut = nodes.flatMap((node) => collectEditIds([node], locationParentId(document, node.id)));
    const warnings = collectNodeWarnings(nodes);
    const result: EditResult = returnMode === "full" ? { ids: idsOut, warnings, nodes } : { ids: idsOut, warnings };
    return { document, result };
  });
}

export async function duplicateNodesOp(
  filePath: string,
  ids: string[],
  offset?: { x?: number; y?: number },
  returnMode: ReturnMode = "ids",
) {
  return withDocument(filePath, duplicateNodesEdit(ids, offset, returnMode));
}

function booleanNodesEdit(ids: string[], op: BooleanOp, radius = 0, returnMode: ReturnMode = "ids") {
  return edit((doc) => {
    const parent = locationParentId(doc, ids[0]);
    const { document, node } = booleanNodesInDoc(doc, ids, op, radius);
    return { document, result: summarizeEdit([node], parent, [], returnMode) };
  });
}

export async function booleanNodesOp(
  filePath: string,
  ids: string[],
  op: BooleanOp,
  radius = 0,
  returnMode: ReturnMode = "ids",
) {
  return withDocument(filePath, booleanNodesEdit(ids, op, radius, returnMode));
}

export async function vectorizeImageOp(
  filePath: string,
  nodeId: string,
  options: VectorizeOptions = {},
  returnMode: ReturnMode = "ids",
) {
  return runVectorizeImage(filePath, nodeId, options, returnMode);
}

export async function previewVectorizeOp(
  filePath: string,
  nodeId: string,
  options: VectorizeOptions = {},
) {
  return runPreviewVectorize(filePath, nodeId, options);
}

export function alignNodesEdit(
  ids: string[],
  align: AlignTo,
  relativeTo: AlignRelativeTo = "auto",
  returnMode: ReturnMode = "ids",
) {
  return edit((doc) => {
    const parent = locationParentId(doc, ids[0]);
    const document = alignNodesInDoc(doc, ids, align, relativeTo);
    const nodes = ids.map((id) => findNode(document, id)).filter((node): node is DesignNode => Boolean(node));
    return { document, result: summarizeEdit(nodes, parent, [], returnMode) };
  });
}

export async function alignNodesOp(
  filePath: string,
  ids: string[],
  align: AlignTo,
  relativeTo: AlignRelativeTo = "auto",
  returnMode: ReturnMode = "ids",
) {
  return withDocument(filePath, alignNodesEdit(ids, align, relativeTo, returnMode));
}

export function distributeNodesEdit(ids: string[], axis: DistributeAxis, gap?: number, returnMode: ReturnMode = "ids") {
  return edit((doc) => {
    const parent = locationParentId(doc, ids[0]);
    const document = distributeNodesInDoc(doc, ids, axis, gap);
    const nodes = ids.map((id) => findNode(document, id)).filter((node): node is DesignNode => Boolean(node));
    return { document, result: summarizeEdit(nodes, parent, [], returnMode) };
  });
}

export async function distributeNodesOp(
  filePath: string,
  ids: string[],
  axis: DistributeAxis,
  gap?: number,
  returnMode: ReturnMode = "ids",
) {
  return withDocument(filePath, distributeNodesEdit(ids, axis, gap, returnMode));
}

export function reorderNodesEdit(ids: string[], action: ReorderAction, returnMode: ReturnMode = "ids") {
  return edit((doc) => {
    const parent = locationParentId(doc, ids[0]);
    const document = reorderNodesInDoc(doc, ids, action);
    const nodes = ids.map((id) => findNode(document, id)).filter((node): node is DesignNode => Boolean(node));
    return { document, result: summarizeEdit(nodes, parent, [], returnMode) };
  });
}

export async function reorderNodesOp(filePath: string, ids: string[], action: ReorderAction, returnMode: ReturnMode = "ids") {
  return withDocument(filePath, reorderNodesEdit(ids, action, returnMode));
}

/** One frame of an in-memory document, ready for resvg (images embedded, text measured). */
async function prepareFrame(doc: DesignDocument, documentPath: string, frameId?: string, extraRoots: string[] = []) {
  return prepareFrameForExport(requireFrame(syncDocument(doc), frameId), documentPath, extraRoots);
}

async function preparedFrame(filePath: string, frameId?: string, extraRoots: string[] = []) {
  const resolved = resolveDocumentPath(filePath);
  return prepareFrame(await openDocumentFile(resolved), resolved, frameId, extraRoots);
}

export type ExportSvgOptions = {
  frameId?: string;
  ids?: string[];
  transparent?: boolean;
  assetRoots?: string[];
  overwrite?: boolean;
};

/** Render an SVG export of an in-memory document and check its target; the caller writes `svg`. */
export async function renderSvgExport(doc: DesignDocument, documentPath: string, outPath: string, options: ExportSvgOptions = {}) {
  const resolvedOut = resolveDocumentPath(outPath);
  await assertWritableFiles([resolvedOut], options.overwrite !== false);
  const { frame, fontFiles } = await prepareFrame(doc, documentPath, options.frameId, options.assetRoots);
  const svg = frameToSvg(frame, {
    selectionOnly: options.ids,
    transparent: options.transparent,
  });
  return {
    outPath: resolvedOut,
    bytes: Buffer.byteLength(svg),
    warnings: exportWarnings(frame, fontFiles),
    unchangedSincePrevious: await unchangedSincePrevious(resolvedOut, svg),
    svg,
  };
}

export async function exportSvgOp(filePath: string, outPath: string, options: ExportSvgOptions = {}) {
  const resolved = resolveDocumentPath(filePath);
  const { svg, ...summary } = await renderSvgExport(await openDocumentFile(resolved), resolved, outPath, options);
  await writeFiles([{ path: summary.outPath, data: svg }]);
  return summary;
}

export async function previewPngOp(
  filePath: string,
  options: { frameId?: string; ids?: string[]; size?: string; transparent?: boolean } = {},
) {
  const { frame, fontFiles } = await preparedFrame(filePath, options.frameId);
  return exportFramePngResult(frame, {
    nodeIds: options.ids,
    size: options.size ?? DEFAULT_EXPORT_SIZE,
    transparent: options.transparent,
    fontFiles,
  });
}

export type ExportPngOptions = {
  frameId?: string;
  ids?: string[];
  size?: string;
  preset?: string;
  transparent?: boolean;
  assetRoots?: string[];
  overwrite?: boolean;
};

/** Render a PNG export of an in-memory document and check its target; the caller writes `png`. */
export async function renderPngExport(doc: DesignDocument, documentPath: string, outPath: string, options: ExportPngOptions = {}) {
  const size = presetSize(options.preset, options.size);
  const resolvedOut = resolveDocumentPath(outPath);
  await assertWritableFiles([resolvedOut], options.overwrite !== false);
  const { frame, fontFiles } = await prepareFrame(doc, documentPath, options.frameId, options.assetRoots);
  const result = exportFramePngResult(frame, {
    nodeIds: options.ids,
    size: size ?? DEFAULT_EXPORT_SIZE,
    transparent: options.transparent,
    fontFiles,
  });
  return {
    outPath: resolvedOut,
    width: result.size.width,
    height: result.size.height,
    scale: result.size.scale,
    size: result.size.spec,
    warnings: exportWarnings(frame, fontFiles),
    unchangedSincePrevious: await unchangedSincePrevious(resolvedOut, result.png),
    png: result.png,
  };
}

export async function exportPngOp(filePath: string, outPath: string, options: ExportPngOptions = {}) {
  const { png: _png, ...summary } = await exportPngWithImageOp(filePath, outPath, options);
  return summary;
}

/** exportPngOp plus the PNG bytes that were written, for callers that show a preview. */
export async function exportPngWithImageOp(filePath: string, outPath: string, options: ExportPngOptions = {}) {
  const resolved = resolveDocumentPath(filePath);
  const out = await renderPngExport(await openDocumentFile(resolved), resolved, outPath, options);
  await writeFiles([{ path: out.outPath, data: out.png }]);
  return out;
}

export async function exportAllOp(filePath: string, { preset, ...options }: BatchExportOptions & { preset?: string }) {
  const sizes = presetSizes(preset, options.sizes);
  const resolved = resolveDocumentPath(filePath);
  const doc = await openDocumentFile(resolved);
  return exportAllFrames(doc, { ...options, sizes, documentPath: resolved });
}

export type { VectorizeOptions, VectorizePreview } from "./vectorize.js";
export { exportReviewOp } from "./review.js";
export {
  VECTORIZE_MAX_PATHS,
  VECTORIZE_MAX_SUBPATHS,
  VECTORIZE_MAX_PATH_CHARS,
  VectorizeSizeError,
  vectorizeLayerStats,
} from "./vectorize.js";

function summarizeNode(node: DesignNode) {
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
