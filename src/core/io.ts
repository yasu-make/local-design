import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { FILE_EXTENSION } from "../constants.js";
import { isDirectory, lexicallyExists, resolveRealPath } from "./paths.js";
import { parseDocument } from "./schema.js";
import type { DesignDocument } from "./types.js";

export class DocumentNotFoundError extends Error {
  constructor(filePath: string) {
    super(`File not found: ${filePath}`);
    this.name = "DocumentNotFoundError";
  }
}

/** A new document's path was given a different extension and a file already has that name. */
export class DocumentExistsError extends Error {
  constructor(readonly path: string) {
    super(`File already exists: ${path}`);
    this.name = "DocumentExistsError";
  }
}

export function serializeDocument(doc: DesignDocument): string {
  return `${JSON.stringify(doc, null, 2)}\n`;
}

export async function loadDocumentFile(filePath: string): Promise<DesignDocument> {
  let raw: string;
  try {
    raw = await readFile(filePath, "utf8");
  } catch (error) {
    const err = error as NodeJS.ErrnoException;
    if (err.code === "ENOENT") {
      throw new DocumentNotFoundError(filePath);
    }
    throw error;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(`Invalid JSON in ${filePath}`);
  }
  return parseDocument(parsed);
}

export async function saveDocumentFile(filePath: string, doc: DesignDocument): Promise<void> {
  await writeFiles([{ path: filePath, data: serializeDocument(doc) }]);
}

/** A failed writeFiles: `path` is the file it failed on, `code` the fs error code. */
export class WriteFilesError extends Error {
  readonly code?: string;

  constructor(
    readonly path: string,
    cause: unknown,
  ) {
    super(cause instanceof Error ? cause.message : String(cause), { cause });
    this.name = "WriteFilesError";
    this.code = (cause as NodeJS.ErrnoException | undefined)?.code;
  }
}

export async function readIfExists(filePath: string): Promise<Buffer | null> {
  try {
    return await readFile(filePath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

/**
 * Write every file or none. Each is written to a temp file beside it (making missing folders),
 * then all are renamed into place. On a failure the temp files are removed, files already replaced
 * get their old contents back, and files that did not exist are removed again.
 */
export async function writeFiles(files: Array<{ path: string; data: string | Buffer }>): Promise<void> {
  const temps: string[] = [];
  const replaced: Array<{ path: string; previous: Buffer | null }> = [];
  let index = 0;
  try {
    for (; index < files.length; index += 1) {
      const file = files[index];
      await mkdir(path.dirname(file.path), { recursive: true });
      const temp = `${file.path}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;
      temps.push(temp);
      await writeFile(temp, file.data, { flag: "wx" });
    }
    for (index = 0; index < files.length; index += 1) {
      const previous = await readIfExists(files[index].path);
      await rename(temps[index], files[index].path);
      replaced.push({ path: files[index].path, previous });
    }
  } catch (error) {
    for (const { path: filePath, previous } of replaced.reverse()) {
      await (previous ? writeFile(filePath, previous) : rm(filePath, { force: true })).catch(() => undefined);
    }
    await Promise.all(temps.map((temp) => rm(temp, { force: true })));
    throw new WriteFilesError(files[index]?.path ?? "", error);
  }
}

export function resolveDocumentPath(inputPath: string): string {
  return resolveRealPath(inputPath);
}

/**
 * Where a new document is saved: the path ending in .design.json ("foo", "foo.json" and "foo.design"
 * become "foo.design.json"; a trailing .design.json/.json/.design in another case is replaced, because
 * the editor and the Mac app only open the lowercase extension), resolved like resolveDocumentPath.
 * Throws DocumentExistsError when the name was changed and the new name is taken, so a file the caller
 * did not name is never replaced, and an Error for a folder (so "." does not become "../<folder>.design.json").
 */
export function resolveNewDocumentPath(inputPath: string): string {
  const typed = path.resolve(inputPath);
  if (isDirectory(typed)) throw new Error(`Path is a folder, not a file: ${typed}`);
  if (typed.endsWith(FILE_EXTENSION)) return resolveDocumentPath(typed);
  const target = `${typed.replace(/(\.design\.json|\.json|\.design)$/i, "")}${FILE_EXTENSION}`;
  if (lexicallyExists(target)) throw new DocumentExistsError(target);
  return resolveDocumentPath(target);
}
