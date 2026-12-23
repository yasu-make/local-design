import { API_TOKEN_HEADER, API_TOKEN_QUERY, OUTSIDE_WORKSPACE_ERROR } from "../constants";
import type { MeasuredText } from "../core/document";
import type { DesignDocument, DesignWarning } from "../core/types";
import { editorToken } from "../core/image-href";
import { COPY } from "./copy";

function apiToken(): string {
  const token = editorToken();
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
  stamp?: string;
  path: string;
  document: DesignDocument;
  recent?: RecentFile[];
}

export async function fetchDocument(file: string, watch = false): Promise<OpenedDocument> {
  const res = await fetch(`/api/document?file=${encodeURIComponent(file)}${watch ? "&watch=1" : ""}`, { headers: apiHeaders() });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(openError(res.status, body.error));
  return body;
}

/** Loading answers 400 for a wrong extension, broken JSON, or an invalid document; the editor shows one short line. */
function openError(status: number, error: string | undefined): string {
  if (error === OUTSIDE_WORKSPACE_ERROR) return COPY.outsideWorkspace;
  if (status === 400) return COPY.cantOpen;
  return error ?? COPY.loadFailed;
}

export async function fetchRecentFiles(): Promise<RecentFile[]> {
  const res = await fetch("/api/recent", { headers: apiHeaders() });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? COPY.loadFailed);
  return Array.isArray(body.files) ? body.files : [];
}

export type DocumentDialogResult =
  | ({ status: "ok" } & OpenedDocument)
  | { status: "cancel" }
  | { status: "unsupported" };

/** new/open show a native dialog starting near `path`; open-recent opens `path` itself. new uses `template`. */
export async function documentDialog(
  action: "new" | "open" | "open-recent",
  path?: string,
  template?: string,
): Promise<DocumentDialogResult> {
  const res = await fetch(`/api/document/${action}`, {
    method: "POST",
    headers: apiHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({ path, template }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(action === "new" ? (body.error ?? COPY.loadFailed) : openError(res.status, body.error));
  return body as DocumentDialogResult;
}

declare global {
  interface Window {
    openDroppedDesign?: (file: File) => Promise<OpenedDocument>;
  }
}

export async function openDroppedDocument(file: File): Promise<OpenedDocument> {
  if (window.openDroppedDesign) return window.openDroppedDesign(file);
  const res = await fetch("/api/document/import", {
    method: "POST",
    headers: apiHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({ document: JSON.parse(await file.text()) }),
  });
  if (!res.ok) throw new Error(COPY.loadFailed);
  return res.json();
}

export class DiskConflict extends Error {}

export async function putDocument(file: string, document: DesignDocument, baseStamp?: string) {
  const res = await fetch("/api/document", {
    method: "PUT",
    headers: apiHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({ path: file, document, baseStamp }),
  });
  const body = await res.json().catch(() => ({}));
  if (res.status === 409) throw new DiskConflict(COPY.conflict);
  if (!res.ok) throw new Error(body.error ?? COPY.saveFailed);
  return { measured: (body.textMetrics ?? {}) as Record<string, MeasuredText>, stamp: body.stamp as string | undefined };
}

export async function fetchExportDialogSupport(): Promise<{ saveFile: boolean; folder: boolean }> {
  const res = await fetch("/api/export/dialog", { headers: apiHeaders() });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? COPY.exportFailed);
  return body as { saveFile: boolean; folder: boolean };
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
  if (!res.ok) throw new Error(await readError(res, COPY.exportFailed));
  return (await res.json()) as ChooseDestinationResult;
}

export async function chooseExportFolder(payload: { path: string }): Promise<ChooseDestinationResult> {
  const res = await fetch("/api/export/choose-folder", {
    method: "POST",
    headers: apiHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(await readError(res, COPY.exportFailed));
  return (await res.json()) as ChooseDestinationResult;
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
  if (!res.ok) throw new Error(await readError(res, COPY.vectorizeFailed));
  return res.json();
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
  if (!res.ok) throw new Error(await readError(res, COPY.vectorizeFailed));
  return res.json();
}

export function watchDocument(file: string, onChange: () => void, onConnection: (connected: boolean) => void): () => void {
  const params = new URLSearchParams();
  params.set("file", file);
  params.set(API_TOKEN_QUERY, apiToken());
  const source = new EventSource(`/api/events?${params.toString()}`);
  source.onerror = () => onConnection(false);
  source.onmessage = (event) => {
    try {
      const data = JSON.parse(event.data) as { type: string };
      if (data.type === "ready") onConnection(true);
      if (data.type === "changed" || data.type === "ready") onChange();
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

export async function fetchFrameWarnings(payload: { path: string; frameId: string }, signal: AbortSignal): Promise<DesignWarning[]> {
  const res = await fetch("/api/warnings", {
    signal,
    method: "POST",
    headers: apiHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify(payload),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? COPY.loadFailed);
  return Array.isArray(body.warnings) ? body.warnings : [];
}

/** The frame at 320w and 160w plus a 160w gray copy, side by side. */
export async function previewReview(payload: { path: string; frameId: string }): Promise<Blob> {
  const res = await fetch("/api/export/review", {
    method: "POST",
    headers: apiHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(await readError(res, COPY.warnings.reviewFailed));
  return res.blob();
}

export interface DocumentFontFace {
  index: number;
  family: string;
  weight: number;
  style: string;
}

/** Fonts next to the document (and in its fonts/ folder) that the editor should load. */
export async function fetchDocumentFonts(file: string): Promise<DocumentFontFace[]> {
  const res = await fetch(`/api/fonts?file=${encodeURIComponent(file)}`, { headers: apiHeaders() });
  if (!res.ok) throw new Error(await readError(res, COPY.loadFailed));
  const body = (await res.json()) as { faces?: DocumentFontFace[] };
  return body.faces ?? [];
}

/** Font families export can draw: bundled first, then the document's fonts, then the system's. */
export async function fetchFontFamilies(file: string): Promise<string[]> {
  const res = await fetch(`/api/font-families?file=${encodeURIComponent(file)}`, { headers: apiHeaders() });
  if (!res.ok) throw new Error(await readError(res, COPY.loadFailed));
  const body = (await res.json()) as { families?: string[] };
  return body.families ?? [];
}

export async function fetchDocumentFont(file: string, index: number): Promise<ArrayBuffer> {
  const res = await fetch(`/api/font?file=${encodeURIComponent(file)}&index=${index}`, { headers: apiHeaders() });
  if (!res.ok) throw new Error(await readError(res, COPY.loadFailed));
  return res.arrayBuffer();
}

export async function publishSelection(path: string, session: string,
  selection: { frameId: string; ids: string[]; unsaved: boolean } | null) {
  const res = await fetch("/api/editor/selection", {
    method: "POST",
    headers: apiHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({ path, session, selection }),
    keepalive: !selection,
  });
  if (!res.ok) throw new Error("Unable to share selection");
}
