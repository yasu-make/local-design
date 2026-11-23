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

export class ExportExistsHttpError extends Error {
  readonly files: string[];

  constructor(message: string, files: string[]) {
    super(message);
    this.name = "ExportExistsHttpError";
    this.files = files;
  }
}

export interface RecentFile {
  path: string;
  name: string;
}

export interface OpenedDocument {
  path: string;
  document: DesignDocument;
  handle?: string;
  recent?: RecentFile[];
}

export async function fetchDocument(file: string): Promise<OpenedDocument> {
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

export async function fetchRecentFiles(): Promise<RecentFile[]> {
  const res = await fetch("/api/recent", { headers: apiHeaders() });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? COPY.loadFailed);
  return Array.isArray(body.files) ? body.files : [];
}

export type DocumentDialogResult =
  | ({ status: "ok" } & OpenedDocument & { handle: string; displayPath: string; recent: RecentFile[] })
  | { status: "cancel" }
  | { status: "unsupported" };

async function postDocumentDialog(
  url: string,
  payload: { path?: string; save?: { path: string; document: DesignDocument } },
): Promise<DocumentDialogResult> {
  const res = await fetch(url, {
    method: "POST",
    headers: apiHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify(payload),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? COPY.loadFailed);
  return body as DocumentDialogResult;
}

export async function createDocumentViaDialog(payload: {
  path?: string;
  save?: { path: string; document: DesignDocument };
}): Promise<DocumentDialogResult> {
  return postDocumentDialog("/api/document/new", payload);
}

export async function openDocumentViaDialog(payload: {
  path?: string;
  save?: { path: string; document: DesignDocument };
}): Promise<DocumentDialogResult> {
  return postDocumentDialog("/api/document/open", payload);
}

export async function openRecentDocument(payload: {
  path: string;
  save?: { path: string; document: DesignDocument };
}): Promise<DocumentDialogResult> {
  return postDocumentDialog("/api/document/open-recent", payload);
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

export async function fetchExportDialogSupport(): Promise<{
  saveFile: boolean;
  openFile: boolean;
  folder: boolean;
}> {
  const res = await fetch("/api/export/dialog", { headers: apiHeaders() });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? COPY.exportFailed);
  return body as { saveFile: boolean; openFile: boolean; folder: boolean };
}

export type ChooseDestinationResult =
  | { status: "ok"; handle: string; displayPath: string }
  | { status: "cancel" }
  | { status: "unsupported" };

export async function chooseExportFile(payload: {
  path: string;
  defaultName: string;
}): Promise<ChooseDestinationResult> {
  const res = await fetch("/api/export/choose-file", {
    method: "POST",
    headers: apiHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify(payload),
  });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error ?? COPY.exportFailed);
  return body as ChooseDestinationResult;
}

export async function chooseExportFolder(payload: { path: string }): Promise<ChooseDestinationResult> {
  const res = await fetch("/api/export/choose-folder", {
    method: "POST",
    headers: apiHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify(payload),
  });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error ?? COPY.exportFailed);
  return body as ChooseDestinationResult;
}

export async function previewExport(payload: {
  path: string;
  frameId?: string;
  nodeIds?: string[];
  size?: string;
  transparent?: boolean;
}): Promise<{ blob: Blob; width: number; height: number; scale: number; size: string }> {
  const res = await fetch("/api/export/preview", {
    method: "POST",
    headers: apiHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({ ...payload, ids: payload.nodeIds }),
  });
  if (!res.ok) throw new Error(await readError(res, COPY.exportFailed));
  const blob = await res.blob();
  return {
    blob,
    width: Number(res.headers.get("X-Export-Width") ?? 0),
    height: Number(res.headers.get("X-Export-Height") ?? 0),
    scale: Number(res.headers.get("X-Export-Scale") ?? 1),
    size: res.headers.get("X-Export-Size") ?? "",
  };
}

async function parseExportResponse(res: Response): Promise<unknown> {
  const body = await res.json().catch(() => ({}));
  if (res.status === 409 && body && typeof body === "object" && body.code === "exists") {
    throw new ExportExistsHttpError(body.error ?? COPY.exportFailed, Array.isArray(body.files) ? body.files : []);
  }
  if (!res.ok) throw new Error(body.error ?? COPY.exportFailed);
  return body;
}

export async function exportViaApi(
  kind: "png" | "svg",
  payload: {
    path: string;
    handle: string;
    frameId?: string;
    nodeIds?: string[];
    size?: string;
    transparent?: boolean;
    overwrite?: boolean;
  },
): Promise<{ outPath: string }> {
  const res = await fetch(`/api/export/${kind}`, {
    method: "POST",
    headers: apiHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({ ...payload, ids: payload.nodeIds }),
  });
  return (await parseExportResponse(res)) as { outPath: string };
}

export async function exportAllViaApi(payload: {
  path: string;
  handle: string;
  formats?: Array<"png" | "svg">;
  sizes?: string[];
  frameIds?: string[];
  pattern?: string;
  transparent?: boolean;
  overwrite?: boolean;
}): Promise<{ files: Array<{ outPath: string }> }> {
  const res = await fetch("/api/export/all", {
    method: "POST",
    headers: apiHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify(payload),
  });
  return (await parseExportResponse(res)) as { files: Array<{ outPath: string }> };
}

export type VectorizeApiOptions = {
  path: string;
  id: string;
  colors?: number;
  detail?: number;
  smooth?: number;
  removeBackground?: boolean;
};

export async function vectorizeViaApi(
  payload: VectorizeApiOptions,
): Promise<{ ids: Array<{ id: string; parent: string }> }> {
  const res = await fetch("/api/vectorize", {
    method: "POST",
    headers: apiHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify(payload),
  });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error ?? COPY.vectorizeFailed);
  return body;
}

export async function previewVectorizeViaApi(payload: VectorizeApiOptions): Promise<{
  layers: Array<{ fill: string; d: string }>;
  stats: { paths: number; subpaths: number; chars: number };
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
}> {
  const res = await fetch("/api/vectorize/preview", {
    method: "POST",
    headers: apiHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify(payload),
  });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error ?? COPY.vectorizeFailed);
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
