import { syncInstances } from "./components.js";
import { requireFrame } from "./document.js";
import { prepareFrameForExport } from "./export-prepare.js";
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

export async function frameWarningsOp(
  filePath: string,
  frameId?: string,
  assetRoots: string[] = [],
): Promise<{ frameId: string; warnings: DesignWarning[] }> {
  const resolved = resolveDocumentPath(filePath);
  const doc = syncInstances(await loadDocumentFile(resolved));
  const source = requireFrame(doc, frameId);
  const { frame, fontFiles } = await prepareFrameForExport(source, resolved, assetRoots);
  return { frameId: source.id, warnings: frameWarnings(frame, fontFiles) };
}
