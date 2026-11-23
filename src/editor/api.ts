import { API_TOKEN_GLOBAL, API_TOKEN_HEADER, API_TOKEN_QUERY } from "../constants";
import type { DesignDocument } from "../core/types";
import { COPY } from "./copy";

declare global {
  interface Window {
    __LOCAL_DESIGN_TOKEN__?: string;
  }
}

function apiToken(): string {
  const token = window[API_TOKEN_GLOBAL as "__LOCAL_DESIGN_TOKEN__"];
  if (!token) throw new Error("Missing local-design API token");
  return token;
}

function apiHeaders(extra?: HeadersInit): Headers {
  const headers = new Headers(extra);
  headers.set(API_TOKEN_HEADER, apiToken());
  return headers;
}

async function readError(res: Response, fallback: string): Promise<string> {
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  return body.error ?? fallback;
}

export async function fetchDocument(file: string): Promise<{ path: string; document: DesignDocument }> {
  const res = await fetch(`/api/document?file=${encodeURIComponent(file)}`, { headers: apiHeaders() });
  if (res.status === 404) {
    const error = new Error(await readError(res, COPY.loadFailed));
    (error as Error & { status: number }).status = 404;
    throw error;
  }
  const body = await res.json();
  if (!res.ok) throw new Error(body.error ?? COPY.loadFailed);
  return body;
}

export async function putDocument(file: string, document: DesignDocument): Promise<void> {
  const res = await fetch("/api/document", {
    method: "PUT",
    headers: apiHeaders({ "Content-Type": "application/json" }),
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
    headers: apiHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({ ...payload, ids: payload.nodeIds }),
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
    headers: apiHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify(payload),
  });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error ?? COPY.exportFailed);
  return body;
}

export function watchDocument(file: string, onChange: () => void): () => void {
  const params = new URLSearchParams();
  params.set("file", file);
  params.set(API_TOKEN_QUERY, apiToken());
  const source = new EventSource(`/api/events?${params.toString()}`);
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

export function isNotFoundError(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && "status" in error && error.status === 404);
}
