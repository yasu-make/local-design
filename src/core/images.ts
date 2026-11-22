import { readFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { isDataUrl, isRemoteUrl } from "./image-href.js";
import type { DesignNode, Frame } from "./types.js";

export { browserImageHref, isDataUrl, isRemoteUrl } from "./image-href.js";

export function isAbsoluteFilePath(src: string): boolean {
  return path.isAbsolute(src);
}

export class AssetPathError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AssetPathError";
  }
}

export function isInsideDirectory(filePath: string, directory: string): boolean {
  const base = path.resolve(directory);
  const target = path.resolve(filePath);
  const relative = path.relative(base, target);
  return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
}

/**
 * Resolve an image src against the document file. Only files inside the document
 * directory (and its subfolders) are allowed. Absolute paths and `..` that leave
 * that directory are rejected.
 */
export function resolveDocumentAssetPath(src: string, documentPath: string): string {
  const trimmed = src.trim();
  if (!trimmed) {
    throw new AssetPathError("Image src is empty");
  }
  if (isDataUrl(trimmed) || isRemoteUrl(trimmed)) {
    throw new AssetPathError("Image src must be a local path inside the document directory");
  }
  const docDir = path.resolve(path.dirname(documentPath));
  const resolved = path.isAbsolute(trimmed) ? path.resolve(trimmed) : path.resolve(docDir, trimmed);
  if (!isInsideDirectory(resolved, docDir)) {
    throw new AssetPathError(
      `Image path is outside the document directory (document: ${docDir}, src: ${src})`,
    );
  }
  return resolved;
}

export function resolveImagePath(src: string, documentPath?: string): string {
  const trimmed = src.trim();
  if (!trimmed) return trimmed;
  if (isDataUrl(trimmed) || isRemoteUrl(trimmed)) return trimmed;
  if (documentPath) return resolveDocumentAssetPath(trimmed, documentPath);
  if (isAbsoluteFilePath(trimmed)) return path.normalize(trimmed);
  return trimmed;
}

function mimeFromPath(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === ".jpg" || ext === ".jpeg") return "image/jpeg";
  if (ext === ".gif") return "image/gif";
  if (ext === ".webp") return "image/webp";
  if (ext === ".svg") return "image/svg+xml";
  return "image/png";
}

export async function fileToDataUrl(filePath: string): Promise<string> {
  const bytes = await readFile(filePath);
  return `data:${mimeFromPath(filePath)};base64,${bytes.toString("base64")}`;
}

export async function embedImageSrc(src: string, documentPath?: string): Promise<string> {
  const trimmed = src.trim();
  if (!trimmed || isDataUrl(trimmed) || /^https?:/i.test(trimmed)) return trimmed;
  const resolved = documentPath ? resolveDocumentAssetPath(trimmed, documentPath) : resolveImagePath(trimmed);
  if (resolved.startsWith("file:")) return resolved;
  try {
    return await fileToDataUrl(resolved);
  } catch (error) {
    const err = error as NodeJS.ErrnoException;
    if (err.code === "ENOENT") {
      throw new Error(`Image not found: ${src} (resolved to ${resolved} from ${documentPath ?? "(no document path)"})`);
    }
    throw error;
  }
}

export function collectImageSrcs(nodes: DesignNode[]): string[] {
  const out: string[] = [];
  const walk = (list: DesignNode[]) => {
    for (const node of list) {
      if (node.type === "image") out.push(node.src);
      if (node.type === "group") walk(node.children);
    }
  };
  walk(nodes);
  return out;
}

export async function embedFrameImages(frame: Frame, documentPath?: string): Promise<Frame> {
  const clone = structuredClone(frame);
  const walk = async (nodes: DesignNode[]) => {
    for (const node of nodes) {
      if (node.type === "image") {
        node.src = await embedImageSrc(node.src, documentPath);
      }
      if (node.type === "group") await walk(node.children);
    }
  };
  await walk(clone.children);
  return clone;
}

export function fileUrlFor(src: string, documentPath?: string): string {
  const resolved = resolveImagePath(src, documentPath);
  if (isDataUrl(resolved) || isRemoteUrl(resolved)) return resolved;
  return pathToFileURL(resolved).href;
}
