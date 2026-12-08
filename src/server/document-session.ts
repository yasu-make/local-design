import { lstatSync } from "node:fs";
import path from "node:path";
import { DEFAULTS, FILE_EXTENSION } from "../constants.js";
import { createEmptyDocument } from "../core/document.js";
import { loadDocumentFile, saveDocumentFile } from "../core/io.js";
import { resolveRealPath } from "../core/paths.js";
import { syncStyle } from "../core/style.js";
import { templateFrame } from "../core/templates.js";
import type { DesignDocument, FrameInput } from "../core/types.js";
import type { NativeDialogRunner } from "./export-destination.js";
import type { RecentFile, RecentFilesStore } from "./recent-files.js";
import { isDesignDocumentPath, RequestPathError } from "./security.js";

export interface DocumentSessionOpen {
  status: "ok";
  path: string;
  document: DesignDocument;
  recent: RecentFile[];
}

export type DocumentDialogResult = DocumentSessionOpen | { status: "cancel" } | { status: "unsupported" };

export function ensureDesignJsonPath(filePath: string): string {
  const resolved = resolveRealPath(filePath);
  if (resolved.endsWith(FILE_EXTENSION)) return resolved;
  if (resolved.toLowerCase().endsWith(".json")) {
    return `${resolved.slice(0, -".json".length)}${FILE_EXTENSION}`;
  }
  return `${resolved}${FILE_EXTENSION}`;
}

/** Paths the user picked in a native dialog during this server session. */
export class DocumentSessionStore {
  private readonly allowed = new Set<string>();

  constructor(
    private readonly runDialog: NativeDialogRunner,
    private readonly recent: RecentFilesStore,
  ) {}

  isAllowed(filePath: string): boolean {
    return this.allowed.has(resolveRealPath(filePath));
  }

  async chooseNew(options: { defaultDirectory?: string; template?: string }): Promise<DocumentDialogResult> {
    const frame = options.template === undefined ? undefined : templateFrameOrReject(options.template);
    const result = await this.runDialog({
      kind: "save-file",
      defaultName: DEFAULTS.untitledFile,
      defaultDirectory: options.defaultDirectory,
      prompt: "New",
      extension: FILE_EXTENSION,
    });
    if (result.status !== "ok") return result;
    const filePath = ensureDesignJsonPath(result.path);
    const kind = fileKind(filePath);
    if (kind === "directory") {
      throw new RequestPathError(400, "Save location must be a file, not a folder");
    }
    // The dialog only confirmed replacing the name the user typed, not the renamed one.
    if (kind !== "missing" && filePath !== resolveRealPath(result.path)) {
      throw new RequestPathError(409, `${path.basename(filePath)} already exists`);
    }
    const name = path.basename(filePath, FILE_EXTENSION) || DEFAULTS.untitled;
    const document = createEmptyDocument({ name, frame });
    await saveDocumentFile(filePath, document);
    return this.admit(filePath, document);
  }

  async chooseOpen(options: { defaultDirectory?: string }): Promise<DocumentDialogResult> {
    const result = await this.runDialog({
      kind: "open-file",
      defaultDirectory: options.defaultDirectory,
      prompt: "Open",
      extension: FILE_EXTENSION,
    });
    if (result.status !== "ok") return result;
    const filePath = resolveRealPath(result.path);
    if (!isDesignDocumentPath(filePath)) {
      throw new RequestPathError(400, `Document path must end with ${FILE_EXTENSION}`);
    }
    if (fileKind(filePath) !== "file") {
      throw new RequestPathError(404, `File not found: ${path.basename(filePath)}`);
    }
    return this.admit(filePath, await loadDocumentFile(filePath));
  }

  async openRecent(filePath: string): Promise<DocumentSessionOpen> {
    const resolved = resolveRealPath(filePath);
    if (!this.recent.includes(resolved)) {
      throw new RequestPathError(403, "Path is not in the recent file list");
    }
    return this.admit(resolved, await loadDocumentFile(resolved));
  }

  private async admit(filePath: string, document: DesignDocument): Promise<DocumentSessionOpen> {
    this.allowed.add(filePath);
    return { status: "ok", path: filePath, document: syncStyle(document), recent: await this.recent.record(filePath) };
  }
}

function templateFrameOrReject(template: string): FrameInput {
  try {
    return templateFrame(template);
  } catch (error) {
    throw new RequestPathError(400, error instanceof Error ? error.message : String(error));
  }
}

function fileKind(filePath: string): "file" | "directory" | "other" | "missing" {
  try {
    const stat = lstatSync(filePath);
    return stat.isFile() ? "file" : stat.isDirectory() ? "directory" : "other";
  } catch {
    return "missing";
  }
}
