import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { resolveRealPath } from "./paths.js";
import { parseDocument } from "./schema.js";
import type { DesignDocument } from "./types.js";

export class DocumentNotFoundError extends Error {
  constructor(filePath: string) {
    super(`File not found: ${filePath}`);
    this.name = "DocumentNotFoundError";
  }
}

export function hashDocumentJson(json: string): string {
  return createHash("sha256").update(json).digest("hex");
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
  const json = serializeDocument(doc);
  await mkdir(path.dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(tempPath, json, "utf8");
  await rename(tempPath, filePath);
}

export function resolveDocumentPath(inputPath: string): string {
  return resolveRealPath(inputPath);
}
