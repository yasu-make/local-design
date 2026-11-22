import type { DesignDocument } from "../core/types";
import { COPY } from "./copy";

export async function fetchDocument(file: string): Promise<{ path: string; document: DesignDocument }> {
  const res = await fetch(`/api/document?file=${encodeURIComponent(file)}`);
  const body = await res.json();
  if (!res.ok) throw new Error(body.error ?? COPY.loadFailed);
  return body;
}

export async function putDocument(file: string, document: DesignDocument): Promise<void> {
  const res = await fetch("/api/document", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path: file, document }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? COPY.saveFailedShort);
}

export async function exportViaApi(
  kind: "png" | "svg",
  payload: {
    path: string;
    outPath: string;
    frameId?: string;
    nodeIds?: string[];
    scale?: number;
    transparent?: boolean;
  },
): Promise<{ outPath: string }> {
  const res = await fetch(`/api/export/${kind}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error ?? COPY.exportFailed);
  return body;
}

export async function exportAllViaApi(payload: {
  path: string;
  outDir: string;
  formats?: Array<"png" | "svg">;
  scales?: number[];
  frameIds?: string[];
  pattern?: string;
  transparent?: boolean;
}): Promise<{ files: Array<{ outPath: string }> }> {
  const res = await fetch("/api/export/all", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error ?? COPY.exportFailed);
  return body;
}

export function watchDocument(file: string, onChange: () => void): () => void {
  const source = new EventSource(`/api/events?file=${encodeURIComponent(file)}`);
  source.onmessage = (event) => {
    try {
      const data = JSON.parse(event.data) as { type: string };
      if (data.type === "changed") onChange();
    } catch {
      /* ignore malformed events */
    }
  };
  return () => source.close();
}

export function fileFromLocation(): string | null {
  const params = new URLSearchParams(window.location.search);
  return params.get("file");
}

export function setFileInLocation(file: string): void {
  const url = new URL(window.location.href);
  url.searchParams.set("file", file);
  window.history.replaceState({}, "", url);
}
