import { documentStamp } from "./document-stamp.js";
import { mkdir, mkdtemp } from "node:fs/promises";
import { lstatSync } from "node:fs";
import path from "node:path";
import { DEFAULTS, FILE_EXTENSION } from "../constants.js";
import { createEmptyDocument } from "../core/document.js";
import { DocumentExistsError, loadDocumentFile, resolveNewDocumentPath, saveDocumentFile } from "../core/io.js";
import { isDirectory, resolveRealPath } from "../core/paths.js";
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
  stamp: string;
  recent: RecentFile[];
}

export type DocumentDialogResult = DocumentSessionOpen | { status: "cancel" } | { status: "unsupported" };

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
    const filePath = newDocumentPath(result.path);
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
    return this.openPicked(result.path);
  }

  /** A transferred path must still be the exact canonical file authorized by the source. */
  admitTransfer(source: DocumentSessionStore, filePath: string): void {
    if (!source.allowed.has(filePath) || resolveRealPath(filePath) !== filePath || !isDesignDocumentPath(filePath) || fileKind(filePath) !== "file") {
      throw new RequestPathError(403, "Invalid path");
    }
    this.allowed.add(filePath);
  }

  /** Only native file pickers and the sandboxed desktop drop bridge supply paths. */
  async openPicked(picked: string): Promise<DocumentSessionOpen> {
    if (typeof picked !== "string" || !path.isAbsolute(picked) || !isDesignDocumentPath(picked)) {
      throw new RequestPathError(400, `Document path must end with ${FILE_EXTENSION}`);
    }
    const filePath = resolveRealPath(picked);
    if (!isDesignDocumentPath(filePath)) {
      throw new RequestPathError(400, `Document path must end with ${FILE_EXTENSION}`);
    }
    if (fileKind(filePath) !== "file") {
      throw new RequestPathError(404, `File not found: ${path.basename(filePath)}`);
    }
    return this.admit(filePath, await loadDocumentFile(filePath));
  }

  async importCopy(document: DesignDocument, directory: string): Promise<DocumentSessionOpen> {
    await mkdir(directory, { recursive: true });
    const folder = await mkdtemp(path.join(directory, "design-"));
    const filePath = resolveRealPath(path.join(folder, "imported" + FILE_EXTENSION));
    await saveDocumentFile(filePath, document);
    return this.admit(filePath, document);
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
    return { status: "ok", path: filePath, document: syncStyle(document), stamp: documentStamp(document), recent: await this.recent.record(filePath) };
  }
}

/** The dialog only confirmed replacing the name the user typed, not one with the extension added. */
function newDocumentPath(picked: string): string {
  if (isDirectory(picked)) {
    throw new RequestPathError(400, "Save location must be a file, not a folder");
  }
  try {
    return resolveNewDocumentPath(picked);
  } catch (error) {
    if (error instanceof DocumentExistsError) throw new RequestPathError(409, `${path.basename(error.path)} already exists`);
    throw error;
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
