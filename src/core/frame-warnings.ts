import { syncInstances } from "./components.js";
import { requireFrame } from "./document.js";
import { prepareFrameForExport, type PreparedFrame } from "./export-prepare.js";
import { loadDocumentFile, resolveDocumentPath } from "./io.js";
import { exportWarnings } from "./text-warnings.js";
import { collectNodeWarnings } from "./warnings.js";
import type { DesignWarning, Frame } from "./types.js";

/**
 * Everything worth fixing in one frame: export warnings (layout, text overflow, contrast) plus
 * outlined-group decor warnings. `frame` must come from prepareFrameForExport (text measured).
 */
export function frameWarnings(frame: Frame, fontFiles: string[] = []): DesignWarning[] {
  return [...exportWarnings(frame, fontFiles), ...collectNodeWarnings(frame.children)];
}

/** Load a document and prepare one frame (default: the first) for export. */
export async function loadPreparedFrame(
  filePath: string,
  frameId?: string,
  assetRoots: string[] = [],
): Promise<PreparedFrame & { frameId: string }> {
  const resolved = resolveDocumentPath(filePath);
  const doc = syncInstances(await loadDocumentFile(resolved));
  const source = requireFrame(doc, frameId);
  return { ...(await prepareFrameForExport(source, resolved, assetRoots)), frameId: source.id };
}

export async function frameWarningsOp(
  filePath: string,
  frameId?: string,
): Promise<{ frameId: string; warnings: DesignWarning[] }> {
  const prepared = await loadPreparedFrame(filePath, frameId);
  return { frameId: prepared.frameId, warnings: frameWarnings(prepared.frame, prepared.fontFiles) };
}
