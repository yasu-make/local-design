import { randomBytes } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import path from "node:path";
import { API_TOKEN_GLOBAL, API_TOKEN_HEADER, API_TOKEN_QUERY, FILE_EXTENSION } from "../constants.js";
import { PathJailError, assertPathInside, resolveRealPath } from "../core/paths.js";
import type { DocumentSessionStore } from "./document-session.js";
import type { ExportDestinationStore, NativeDialogRunner, NativeDialogSupport } from "./export-destination.js";
import type { RecentFilesStore } from "./recent-files.js";

export interface LocalServerConfig {
  token: string;
  workspaceRoot: string;
  host: string;
  port: number;
  dialogRunner?: NativeDialogRunner;
  dialogSupport?: NativeDialogSupport;
  destinations?: ExportDestinationStore;
  documents?: DocumentSessionStore;
  recent?: RecentFilesStore;
  recentPath?: string;
}

export function createServerToken(): string {
  return randomBytes(32).toString("base64url");
}

export function resolveWorkspaceRoot(file?: string, workspace?: string): string {
  if (workspace) return resolveRealPath(path.resolve(workspace));
  if (file) return resolveRealPath(path.dirname(path.resolve(file)));
  return resolveRealPath(process.cwd());
}

export function injectHtmlToken(html: string, token: string): string {
  const script = `<script>window.${API_TOKEN_GLOBAL}=${JSON.stringify(token)};</script>`;
  if (html.includes("</head>")) {
    return html.replace("</head>", `${script}</head>`);
  }
  return `${script}${html}`;
}

function allowedHosts(port: number): Set<string> {
  return new Set([`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`]);
}

function allowedOrigins(port: number): Set<string> {
  return new Set([
    `http://127.0.0.1:${port}`,
    `http://localhost:${port}`,
    `http://[::1]:${port}`,
  ]);
}

function requestToken(req: Request): string | undefined {
  const header = req.header(API_TOKEN_HEADER);
  if (typeof header === "string" && header) return header;
  const query = req.query[API_TOKEN_QUERY];
  if (typeof query === "string" && query) return query;
  return undefined;
}

export function hostOriginGuard(config: LocalServerConfig) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const host = (req.headers.host ?? "").toLowerCase();
    if (!allowedHosts(config.port).has(host)) {
      res.status(403).json({ error: "Forbidden host" });
      return;
    }
    const origin = req.headers.origin;
    if (typeof origin === "string" && origin && !allowedOrigins(config.port).has(origin)) {
      res.status(403).json({ error: "Forbidden origin" });
      return;
    }
    next();
  };
}

export function apiCredentialGuard(config: LocalServerConfig) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const token = requestToken(req);
    if (!token) {
      res.status(401).json({ error: "Missing API token" });
      return;
    }
    if (token !== config.token) {
      res.status(403).json({ error: "Invalid API token" });
      return;
    }
    next();
  };
}

export function jsonWriteGuard() {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS") {
      next();
      return;
    }
    const raw = req.headers["content-type"];
    const type = typeof raw === "string" ? raw.split(";")[0].trim().toLowerCase() : "";
    if (type !== "application/json") {
      res.status(400).json({ error: "Content-Type must be application/json" });
      return;
    }
    next();
  };
}

export function isDesignDocumentPath(filePath: string): boolean {
  return filePath.endsWith(FILE_EXTENSION);
}

export function parseRequestPath(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  return path.resolve(value);
}

export function requireDocumentPath(value: unknown, config: LocalServerConfig): string {
  const filePath = parseRequestPath(value);
  if (!filePath) {
    throw new RequestPathError(400, "file path is required");
  }
  if (!isDesignDocumentPath(filePath)) {
    throw new RequestPathError(400, `Document path must end with ${FILE_EXTENSION}`);
  }
  try {
    return assertPathInside(filePath, config.workspaceRoot);
  } catch (error) {
    if (!(error instanceof PathJailError)) throw error;
  }
  const resolved = resolveRealPath(filePath);
  if (config.documents?.isAllowed(resolved)) {
    return resolved;
  }
  if (config.recent?.includes(resolved)) {
    return resolved;
  }
  throw new RequestPathError(403, "Path is outside the server workspace");
}

export function requireDocumentHandleOrPath(
  body: { handle?: unknown; path?: unknown; file?: unknown } | undefined,
  query: { handle?: unknown; file?: unknown; path?: unknown } | undefined,
  config: LocalServerConfig,
): string {
  const handle = body?.handle ?? query?.handle;
  const fromHandle = config.documents?.resolveHandle(handle);
  if (fromHandle) return fromHandle;
  if (typeof handle === "string" && handle.trim()) {
    throw new RequestPathError(400, "Unknown or expired document");
  }
  return requireDocumentPath(body?.path ?? body?.file ?? query?.file ?? query?.path, config);
}

export function requireWorkspaceOutputPath(value: unknown, config: LocalServerConfig): string {
  const filePath = parseRequestPath(value);
  if (!filePath) {
    throw new RequestPathError(400, "output path is required");
  }
  try {
    return assertPathInside(filePath, config.workspaceRoot, true);
  } catch (error) {
    if (error instanceof PathJailError) {
      throw new RequestPathError(403, "Path is outside the server workspace");
    }
    throw error;
  }
}

export class RequestPathError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "RequestPathError";
    this.status = status;
  }
}
