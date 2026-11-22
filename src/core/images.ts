import { readFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { isDataUrl, isRemoteUrl } from "./image-href.js";
import type { DesignNode, Frame } from "./types.js";

export { browserImageHref, isDataUrl, isRemoteUrl } from "./image-href.js";

export function isAbsoluteFilePath(src: string): boolean {
  return path.isAbsolute(src);
}

export function resolveImagePath(src: string, documentPath?: string): string {
  const trimmed = src.trim();
  if (!trimmed) return trimmed;
  if (isDataUrl(trimmed) || isRemoteUrl(trimmed)) return trimmed;
  if (isAbsoluteFilePath(trimmed)) return path.normalize(trimmed);
  if (!documentPath) return trimmed;
  return path.resolve(path.dirname(documentPath), trimmed);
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
  const resolved = resolveImagePath(trimmed, documentPath);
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
