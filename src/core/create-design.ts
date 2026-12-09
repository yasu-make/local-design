import type { AlignRelativeTo, AlignTo, DistributeAxis } from "./align.js";
import { findFrame, findNode, flattenNodes } from "./document.js";
import { loadDocumentFile, resolveDocumentPath, resolveNewDocumentPath, serializeDocument, WriteFilesError, writeFiles } from "./io.js";
import {
  addFrameEdit,
  addNodesEdit,
  alignNodesEdit,
  deleteNodesEdit,
  distributeNodesEdit,
  duplicateNodesEdit,
  groupNodesEdit,
  newDocument,
  reorderNodesEdit,
  renderPngExport,
  renderSvgExport,
  runEdit,
  setStyleEdit,
  textMeasure,
  ungroupNodeEdit,
  updateFrameEdit,
  updateNodesEdit,
  type Edit,
  type ExportPngOptions,
  type ExportSvgOptions,
  type NodeUpdate,
} from "./ops.js";
import { documentFontFiles } from "./text-measure.js";
import type { DesignDocument, FrameInput, PlacedNodeInput, ReturnMode, StylePatch } from "./types.js";

/** Tools `create_design` can run, by tool name. boolean_op is left out: its own `op` field would clash. */
export const CREATE_DESIGN_OPS = [
  "create_document",
  "add_nodes",
  "update_nodes",
  "delete_nodes",
  "group_nodes",
  "ungroup_node",
  "duplicate_nodes",
  "reorder_nodes",
  "align_nodes",
  "distribute_nodes",
  "add_frame",
  "update_frame",
  "set_style",
  "export_png",
  "export_svg",
] as const;

export const CREATE_DESIGN_MAX_OPS = 50;

type Ret = { return?: ReturnMode };

/** Each op takes the same arguments as the tool of that name, without `path`. */
export type DesignOp =
  | { op: "create_document"; name?: string; frame?: FrameInput | false; template?: string }
  | ({ op: "add_nodes"; nodes: PlacedNodeInput[]; parentId?: string } & Ret)
  | ({ op: "update_nodes"; updates: NodeUpdate[] } & Ret)
  | ({ op: "delete_nodes"; ids: string[] } & Ret)
  | ({ op: "group_nodes"; ids: string[] } & Ret)
  | ({ op: "ungroup_node"; id: string } & Ret)
  | ({ op: "duplicate_nodes"; ids: string[]; dx?: number; dy?: number } & Ret)
  | ({ op: "reorder_nodes"; ids: string[]; to: "forward" | "backward" | "front" | "back" | "index"; index?: number } & Ret)
  | ({ op: "align_nodes"; ids: string[]; align: AlignTo; relativeTo?: AlignRelativeTo } & Ret)
  | ({ op: "distribute_nodes"; ids: string[]; axis: DistributeAxis; gap?: number } & Ret)
  | ({ op: "add_frame" } & FrameInput)
  | ({ op: "update_frame"; id: string } & FrameInput)
  | ({ op: "set_style" } & StylePatch)
  | ({ op: "export_png"; outPath: string; preview?: number } & ExportPngOptions)
  | ({ op: "export_svg"; outPath: string } & ExportSvgOptions);

type EditOp = Exclude<DesignOp, { op: "create_document" | "export_png" | "export_svg" }>;

export interface CreateDesignResult {
  saved: boolean;
  path: string;
  steps: Array<Record<string, unknown>>;
  /** The op that failed (or whose file could not be written); nothing was written. */
  error?: { index: number; op: string; message: string };
  /** PNG of the last op when it is export_png with preview. */
  preview?: { png: Buffer; width: number; height: number; maxWidth: number };
}

/** A node or frame id, or a name that matches exactly one node or frame, as an id. */
function idFor(doc: DesignDocument, ref: string): string {
  if (findNode(doc, ref) || findFrame(doc, ref)) return ref;
  const frames = doc.pages.flatMap((page) => page.frames);
  const named = [...frames, ...frames.flatMap((frame) => flattenNodes(frame.children))].filter((item) => item.name === ref);
  if (named.length > 1) throw new Error(`Name "${ref}" matches ${named.length} nodes; use an id`);
  return named[0]?.id ?? ref;
}

/** Let later ops refer to nodes and frames made earlier in the same call by name. */
function withIds<T extends DesignOp>(doc: DesignDocument, op: T): T {
  const out: Record<string, unknown> = { ...op };
  for (const key of ["id", "parentId", "frameId"] as const) {
    if (typeof out[key] === "string") out[key] = idFor(doc, out[key]);
  }
  if (Array.isArray(out.ids)) out.ids = (out.ids as string[]).map((id) => idFor(doc, id));
  if (Array.isArray(out.updates)) out.updates = (out.updates as NodeUpdate[]).map((item) => ({ ...item, id: idFor(doc, item.id) }));
  return out as T;
}

function editFor(op: EditOp): Edit<unknown> {
  switch (op.op) {
    case "add_nodes":
      return addNodesEdit(op.nodes, op.parentId, op.return);
    case "update_nodes":
      return updateNodesEdit(op.updates, op.return);
    case "delete_nodes":
      return deleteNodesEdit(op.ids, op.return);
    case "group_nodes":
      return groupNodesEdit(op.ids, op.return);
    case "ungroup_node":
      return ungroupNodeEdit(op.id, op.return);
    case "duplicate_nodes":
      return duplicateNodesEdit(op.ids, { x: op.dx, y: op.dy }, op.return);
    case "reorder_nodes":
      return reorderNodesEdit(op.ids, op.to === "index" ? { to: "index", index: op.index ?? 0 } : { to: op.to }, op.return);
    case "align_nodes":
      return alignNodesEdit(op.ids, op.align, op.relativeTo, op.return);
    case "distribute_nodes":
      return distributeNodesEdit(op.ids, op.axis, op.gap, op.return);
    case "add_frame": {
      const { op: _op, ...input } = op;
      return addFrameEdit(input);
    }
    case "update_frame": {
      const { op: _op, id, ...patch } = op;
      return updateFrameEdit(id, patch);
    }
    case "set_style": {
      const { op: _op, ...patch } = op;
      return setStyleEdit(patch);
    }
  }
}

/**
 * Run ops in order on one document in memory. The document and every export file are written
 * only after all ops succeed, all or none (see writeFiles); on a failure nothing is written and
 * the steps done so far come back with the error. create_document may only be the first op.
 */
export async function createDesign(filePath: string, ops: DesignOp[]): Promise<CreateDesignResult> {
  const resolved = ops[0]?.op === "create_document" ? resolveNewDocumentPath(filePath) : resolveDocumentPath(filePath);
  const measure = textMeasure(await documentFontFiles(resolved));
  const steps: CreateDesignResult["steps"] = [];
  /** Files to write by path, with the op that made each (a later export to the same path wins). */
  const files = new Map<string, { data: string | Buffer; index: number; op: string }>();
  let doc: DesignDocument | undefined;
  let changedAt = -1;
  let preview: CreateDesignResult["preview"];
  for (const [index, raw] of ops.entries()) {
    try {
      if (raw.op === "create_document") {
        if (index !== 0) throw new Error("create_document must be the first op");
        doc = newDocument(resolved, raw.name, raw.frame, raw.template);
        changedAt = index;
        const frames = doc.pages[0]?.frames.map(({ id, name, width, height }) => ({ id, name, width, height })) ?? [];
        steps.push({ op: raw.op, frames });
        continue;
      }
      doc ??= await loadDocumentFile(resolved);
      const op = withIds(doc, raw);
      if (op.op === "export_png") {
        const { op: _op, outPath, preview: maxWidth, ...options } = op;
        const { png, ...summary } = await renderPngExport(doc, resolved, outPath, options);
        files.set(summary.outPath, { data: png, index, op: op.op });
        steps.push({ op: op.op, ...summary });
        if (maxWidth && index === ops.length - 1) preview = { png, width: summary.width, height: summary.height, maxWidth };
      } else if (op.op === "export_svg") {
        const { op: _op, outPath, ...options } = op;
        const { svg, ...summary } = await renderSvgExport(doc, resolved, outPath, options);
        files.set(summary.outPath, { data: svg, index, op: op.op });
        steps.push({ op: op.op, ...summary });
      } else {
        const { document, result } = runEdit(doc, measure, editFor(op));
        doc = document;
        changedAt = index;
        steps.push({ op: op.op, ...(result as object) });
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { saved: false, path: resolved, steps, error: { index, op: raw.op, message } };
    }
  }
  if (doc && changedAt >= 0) {
    // Last, so the document is replaced only after every export file is in place.
    files.delete(resolved);
    files.set(resolved, { data: serializeDocument(doc), index: changedAt, op: ops[changedAt].op });
  }
  try {
    await writeFiles([...files].map(([filePath, { data }]) => ({ path: filePath, data })));
  } catch (error) {
    const failed = error instanceof WriteFilesError && files.get(error.path);
    if (!failed) throw error;
    return { saved: false, path: resolved, steps, error: { index: failed.index, op: failed.op, message: (error as Error).message } };
  }
  return { saved: changedAt >= 0, path: resolved, steps, preview };
}
