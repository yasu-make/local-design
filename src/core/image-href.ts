/** Browser-safe image URL helpers. Do not import Node built-ins here — the editor bundle uses this. */

export function isDataUrl(src: string): boolean {
  return src.startsWith("data:");
}

export function isRemoteUrl(src: string): boolean {
  return /^(https?:|file:)/i.test(src);
}

export function browserImageHref(src: string, documentPath?: string): string {
  const trimmed = src.trim();
  if (!trimmed || isDataUrl(trimmed) || isRemoteUrl(trimmed)) return trimmed;
  const params = new URLSearchParams();
  if (documentPath) params.set("file", documentPath);
  params.set("src", src);
  return `/api/asset?${params.toString()}`;
}
