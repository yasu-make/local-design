import {
  chooseExportFile,
  ExportExistsHttpError,
  exportViaApi,
} from "./api";

export interface SingleExportRequest {
  path: string;
  kind: "png" | "svg";
  defaultName: string;
  frameId?: string;
  nodeIds?: string[];
  size?: string;
  transparent?: boolean;
  overwrite?: boolean;
  handle?: string;
  displayPath?: string;
  /** Called when the save dialog has closed with a file, before the export runs. */
  onChosen?: () => void;
}

export type SingleExportResult =
  | { status: "exported"; outPath: string }
  | { status: "cancel" }
  | { status: "unsupported" }
  | { status: "exists"; files: string[]; handle: string; displayPath: string };

export async function runSingleExport(request: SingleExportRequest): Promise<SingleExportResult> {
  let handle = request.handle;
  let displayPath = request.displayPath ?? "";
  if (!handle) {
    const chosen = await chooseExportFile({ path: request.path, defaultName: request.defaultName });
    if (chosen.status !== "ok") return chosen;
    handle = chosen.handle;
    displayPath = chosen.displayPath;
  }
  request.onChosen?.();
  try {
    const result = await exportViaApi(request.kind, {
      path: request.path,
      handle,
      frameId: request.frameId,
      nodeIds: request.nodeIds,
      size: request.size,
      transparent: request.transparent,
      overwrite: request.overwrite,
    });
    return { status: "exported", outPath: result.outPath };
  } catch (error) {
    if (error instanceof ExportExistsHttpError) {
      return { status: "exists", files: error.files, handle, displayPath };
    }
    throw error;
  }
}
