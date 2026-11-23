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

export function parseAssetRoots(raw?: string): string[] {
  if (!raw) return [];
  return raw
    .split(/[:;]/g)
    .map((item) => item.trim())
    .filter(Boolean)
    .map((item) => path.resolve(item));
}

export function exportAssetRoots(documentPath?: string, extraRoots: string[] = []): string[] {
  const roots: string[] = [];
  const add = (dir: string) => {
    const resolved = path.resolve(dir);
    if (!roots.includes(resolved)) roots.push(resolved);
  };
  if (documentPath) add(path.dirname(documentPath));
  for (const root of extraRoots) add(root);
  for (const root of parseAssetRoots(process.env.LOCAL_DESIGN_ASSET_ROOTS)) add(root);
  add(process.cwd());
  return roots;
}

export function isAllowedAssetPath(filePath: string, roots: string[]): boolean {
  return roots.some((root) => isInsideDirectory(filePath, root));
}

/**
 * Resolve an image for CLI/MCP export. Allowed: the document directory,
 * extra asset roots, LOCAL_DESIGN_ASSET_ROOTS, and the process working directory.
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
  if (isDataUrl(trimmed) || isRemoteUrl(trimmed)) return trimmed;
  const roots = exportAssetRoots(documentPath, extraRoots);
  const resolved = path.isAbsolute(trimmed)
    ? path.resolve(trimmed)
    : path.resolve(documentPath ? path.dirname(documentPath) : process.cwd(), trimmed);
  if (isAllowedAssetPath(resolved, roots)) return resolved;
  const docDir = documentPath ? path.resolve(path.dirname(documentPath)) : "(no document)";
  throw new AssetPathError(
    `Image path is outside allowed directories (src: ${src}, resolved: ${resolved}, document folder: ${docDir}). ` +
      `Place the file in the document folder, pass --asset-root <dir> (MCP: assetRoots), or set LOCAL_DESIGN_ASSET_ROOTS.`,
  );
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

export async function embedImageSrc(
  src: string,
  documentPath?: string,
  extraRoots: string[] = [],
): Promise<string> {
  const trimmed = src.trim();
  if (!trimmed || isDataUrl(trimmed) || /^https?:/i.test(trimmed)) return trimmed;
  const resolved = resolveExportAssetPath(trimmed, documentPath, extraRoots);
  if (resolved.startsWith("file:")) return resolved;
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
