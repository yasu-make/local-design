import { readFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { mimeForImageKind, sniffImageKind } from "./image-kind.js";
import { isDataUrl, isFileUrl, isRemoteUrl } from "./image-href.js";
import { isPathInside, resolveRealPath } from "./paths.js";
import type { DesignNode, Frame } from "./types.js";

export { browserImageHref, isDataUrl, isFileUrl, isRemoteUrl } from "./image-href.js";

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
  return isPathInside(filePath, directory);
}

function rejectUrlSrc(src: string): void {
  if (isFileUrl(src)) {
    throw new AssetPathError("file: image URLs are not allowed");
  }
  if (isRemoteUrl(src)) {
    throw new AssetPathError("Remote http(s) images cannot be read from disk");
  }
}

/**
 * Resolve an image src against the document file. Only files inside the document
 * directory (and its subfolders) are allowed. Absolute paths, `file:` URLs, and
 * `..` that leave that directory are rejected. Symlinks are compared by realpath.
 */
export function resolveDocumentAssetPath(src: string, documentPath: string): string {
  const trimmed = src.trim();
  if (!trimmed) {
    throw new AssetPathError("Image src is empty");
  }
  if (isDataUrl(trimmed)) {
    throw new AssetPathError("Image src must be a local path inside the document directory");
  }
  rejectUrlSrc(trimmed);
  const docDir = resolveRealPath(path.dirname(documentPath));
  const resolved = resolveRealPath(
    path.isAbsolute(trimmed) ? trimmed : path.resolve(docDir, trimmed),
  );
  if (!isPathInside(resolved, docDir)) {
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
  if (isFileUrl(trimmed)) {
    throw new AssetPathError("file: image URLs are not allowed");
  }
  if (documentPath) return resolveDocumentAssetPath(trimmed, documentPath);
  if (isAbsoluteFilePath(trimmed)) return resolveRealPath(trimmed);
  return trimmed;
}

export function parseAssetRoots(raw?: string): string[] {
  if (!raw) return [];
  return raw
    .split(/[:;]/g)
    .map((item) => item.trim())
    .filter(Boolean)
    .map((item) => resolveRealPath(item));
}

export function exportAssetRoots(documentPath?: string, extraRoots: string[] = []): string[] {
  const roots: string[] = [];
  const add = (dir: string) => {
    const resolved = resolveRealPath(dir);
    if (!roots.includes(resolved)) roots.push(resolved);
  };
  if (documentPath) add(path.dirname(documentPath));
  for (const root of extraRoots) add(root);
  for (const root of parseAssetRoots(process.env.LOCAL_DESIGN_ASSET_ROOTS)) add(root);
  return roots;
}

export function isAllowedAssetPath(filePath: string, roots: string[]): boolean {
  return roots.some((root) => isPathInside(filePath, root));
}

/**
 * Resolve an image for CLI/MCP export. Allowed: the document directory,
 * extra asset roots, and LOCAL_DESIGN_ASSET_ROOTS. The process working
 * directory is not an implicit root.
 */
export function resolveExportAssetPath(
  src: string,
  documentPath?: string,
  extraRoots: string[] = [],
): string {
  const trimmed = src.trim();
  if (!trimmed) {
    throw new AssetPathError("Image src is empty");
  }
  if (isDataUrl(trimmed)) return trimmed;
  rejectUrlSrc(trimmed);
  const roots = exportAssetRoots(documentPath, extraRoots);
  const resolved = resolveRealPath(
    path.isAbsolute(trimmed)
      ? trimmed
      : path.resolve(documentPath ? path.dirname(documentPath) : ".", trimmed),
  );
  if (isAllowedAssetPath(resolved, roots)) return resolved;
  const docDir = documentPath ? resolveRealPath(path.dirname(documentPath)) : "(no document)";
  throw new AssetPathError(
    `Image path is outside allowed directories (src: ${src}, resolved: ${resolved}, document folder: ${docDir}). ` +
      `Place the file in the document folder, pass --asset-root <dir> (MCP: assetRoots), or set LOCAL_DESIGN_ASSET_ROOTS.`,
  );
}

export async function readLocalImage(filePath: string): Promise<{ bytes: Buffer; mime: string }> {
  const bytes = await readFile(filePath);
  const kind = sniffImageKind(bytes);
  if (!kind) {
    throw new AssetPathError("File is not a PNG, JPEG, GIF, WebP, or SVG image");
  }
  return { bytes, mime: mimeForImageKind(kind) };
}

export async function fileToDataUrl(filePath: string): Promise<string> {
  const { bytes, mime } = await readLocalImage(filePath);
  return `data:${mime};base64,${bytes.toString("base64")}`;
}

export async function embedImageSrc(
  src: string,
  documentPath?: string,
  extraRoots: string[] = [],
): Promise<string> {
  const trimmed = src.trim();
  if (!trimmed || isDataUrl(trimmed)) return trimmed;
  if (isFileUrl(trimmed)) {
    throw new AssetPathError("file: image URLs are not allowed");
  }
  if (isRemoteUrl(trimmed)) {
    throw new AssetPathError(
      "Remote http(s) images cannot be embedded in export. Place the file in the document folder or use a data URL.",
    );
  }
  const resolved = resolveExportAssetPath(trimmed, documentPath, extraRoots);
  try {
    return await fileToDataUrl(resolved);
  } catch (error) {
    if (error instanceof AssetPathError) throw error;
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

export async function embedFrameImages(
  frame: Frame,
  documentPath?: string,
  extraRoots: string[] = [],
): Promise<Frame> {
  const clone = structuredClone(frame);
  const walk = async (nodes: DesignNode[]) => {
    for (const node of nodes) {
      if (node.type === "image") {
        node.src = await embedImageSrc(node.src, documentPath, extraRoots);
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
