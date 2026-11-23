import { randomBytes } from "node:crypto";
import { existsSync, lstatSync } from "node:fs";
import path from "node:path";
import { DEFAULTS, FILE_EXTENSION } from "../constants.js";
import { createEmptyDocument } from "../core/document.js";
import { loadDocumentFile, saveDocumentFile } from "../core/io.js";
import { resolveRealPath } from "../core/paths.js";
import type { DesignDocument } from "../core/types.js";
import type { NativeDialogRunner } from "./export-destination.js";
import type { RecentFile, RecentFilesStore } from "./recent-files.js";
import { isDesignDocumentPath, RequestPathError } from "./security.js";

export interface DocumentSessionOpen {
  status: "ok";
  handle: string;
  path: string;
  displayPath: string;
  document: DesignDocument;
  recent: RecentFile[];
}

export type DocumentDialogResult =
  | ({ status: "ok" } & DocumentSessionOpen)
  | { status: "cancel" }
  | { status: "unsupported" };

export function ensureDesignJsonPath(filePath: string): string {
  const resolved = resolveRealPath(filePath);
  if (resolved.endsWith(FILE_EXTENSION)) return resolved;
  if (resolved.toLowerCase().endsWith(".json")) {
    return `${resolved.slice(0, -".json".length)}${FILE_EXTENSION}`;
  }
  return `${resolved}${FILE_EXTENSION}`;
}

export class DocumentSessionStore {
  private readonly handles = new Map<string, string>();
  private readonly allowed = new Set<string>();

  constructor(
    private readonly runDialog: NativeDialogRunner,
    private readonly recent: RecentFilesStore,
  ) {}

  allow(filePath: string): { handle: string; path: string } {
    const resolved = resolveRealPath(filePath);
    const handle = randomBytes(18).toString("base64url");
    this.handles.set(handle, resolved);
    this.allowed.add(resolved);
    return { handle, path: resolved };
  }

  isAllowed(filePath: string): boolean {
    try {
      return this.allowed.has(resolveRealPath(filePath));
    } catch {
      return false;
    }
  }

  resolveHandle(handle: unknown): string | undefined {
    if (typeof handle !== "string" || !handle.trim()) return undefined;
    return this.handles.get(handle);
  }

  async chooseNew(options: { defaultDirectory?: string }): Promise<DocumentDialogResult> {
    const result = await this.runDialog({
      kind: "save-file",
      defaultName: DEFAULTS.untitledFile,
      defaultDirectory: options.defaultDirectory,
      prompt: "New",
      extension: FILE_EXTENSION,
    });
    if (result.status !== "ok") return result;
    const filePath = ensureDesignJsonPath(result.path);
    assertFileLocation(filePath);
    const name = path.basename(filePath, FILE_EXTENSION) || DEFAULTS.untitled;
    const document = createEmptyDocument(name);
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
    assertExistingFile(filePath);
    const document = await loadDocumentFile(filePath);
    return this.admit(filePath, document);
  }

  async openRecent(filePath: string): Promise<DocumentSessionOpen> {
    const resolved = resolveRealPath(filePath);
    if (!this.recent.includes(resolved)) {
      throw new RequestPathError(403, "Path is not in the recent file list");
    }
    if (!isDesignDocumentPath(resolved)) {
      throw new RequestPathError(400, `Document path must end with ${FILE_EXTENSION}`);
    }
    assertExistingFile(resolved);
    const document = await loadDocumentFile(resolved);
    return this.admit(resolved, document);
  }

  private async admit(filePath: string, document: DesignDocument): Promise<DocumentSessionOpen> {
    const allowed = this.allow(filePath);
    const recent = await this.recent.record(allowed.path);
    return {
      status: "ok",
      handle: allowed.handle,
      path: allowed.path,
      displayPath: allowed.path,
      document,
      recent,
    };
  }
}

function assertFileLocation(filePath: string): void {
  try {
    if (lstatSync(filePath).isDirectory()) {
      throw new RequestPathError(400, "Save location must be a file, not a folder");
    }
  } catch (error) {
    if (error instanceof RequestPathError) throw error;
    const err = error as NodeJS.ErrnoException;
    if (err.code !== "ENOENT") throw error;
  }
}

function assertExistingFile(filePath: string): void {
  if (!existsSync(filePath)) {
    throw new RequestPathError(404, `File not found: ${filePath}`);
  }
  try {
    if (!lstatSync(filePath).isFile()) {
      throw new RequestPathError(400, "Open location must be a file");
    }
  } catch (error) {
    if (error instanceof RequestPathError) throw error;
    throw new RequestPathError(404, `File not found: ${filePath}`);
  }
}
