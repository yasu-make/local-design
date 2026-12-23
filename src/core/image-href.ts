/** Browser-safe image URL helpers. Do not import Node built-ins here — the editor bundle uses this. */

import { API_TOKEN_META, API_TOKEN_QUERY } from "../constants.js";

export function isDataUrl(src: string): boolean {
  return src.startsWith("data:");
}

export function isFileUrl(src: string): boolean {
  return /^file:/i.test(src);
}

export function isRemoteUrl(src: string): boolean {
  return /^https?:/i.test(src);
}

export function editorToken(): string | undefined {
  if (typeof document === "undefined") return undefined;
  return document.head.querySelector<HTMLMetaElement>(`meta[name="${API_TOKEN_META}"]`)?.content;
}

export function browserImageHref(src: string, documentPath?: string): string {
  const trimmed = src.trim();
  if (!trimmed || isDataUrl(trimmed)) return trimmed;
  if (isFileUrl(trimmed) || isRemoteUrl(trimmed)) return "";
  const params = new URLSearchParams();
  if (documentPath) params.set("file", documentPath);
  params.set("src", src);
  const token = editorToken();
  if (token) params.set(API_TOKEN_QUERY, token);
  return `/api/asset?${params.toString()}`;
}
