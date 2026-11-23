/** Browser-safe image URL helpers. Do not import Node built-ins here — the editor bundle uses this. */

import { API_TOKEN_GLOBAL, API_TOKEN_QUERY } from "../constants.js";

export function isDataUrl(src: string): boolean {
  return src.startsWith("data:");
}

export function isFileUrl(src: string): boolean {
  return /^file:/i.test(src);
}

export function isRemoteUrl(src: string): boolean {
  return /^https?:/i.test(src);
}

function editorToken(): string | undefined {
  const w = (globalThis as unknown as { window?: Record<string, unknown> }).window;
  if (!w) return undefined;
  const value = w[API_TOKEN_GLOBAL];
  return typeof value === "string" && value ? value : undefined;
}

export function browserImageHref(src: string, documentPath?: string): string {
  const trimmed = src.trim();
  if (!trimmed || isDataUrl(trimmed)) return trimmed;
  if (isFileUrl(trimmed)) return "";
  if (isRemoteUrl(trimmed)) return trimmed;
  const params = new URLSearchParams();
  if (documentPath) params.set("file", documentPath);
  params.set("src", src);
  const token = editorToken();
  if (token) params.set(API_TOKEN_QUERY, token);
  return `/api/asset?${params.toString()}`;
}
