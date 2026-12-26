import { randomBytes, timingSafeEqual } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import path from "node:path";
import {
  API_TOKEN_META,
  API_TOKEN_HEADER,
  API_TOKEN_QUERY,
  FILE_EXTENSION,
  OUTSIDE_WORKSPACE_ERROR,
} from "../constants.js";
import { PathJailError, assertPathInside, resolveRealPath } from "../core/paths.js";
import type { DocumentSessionStore } from "./document-session.js";
import type { ExportDestinationStore, NativeDialogRunner, NativeDialogSupport } from "./export-destination.js";
import type { RecentFilesStore } from "./recent-files.js";

export interface LocalServerConfig {
  token: string;
  /** Vite injects a React refresh module during development only. */
  devNonce?: string;
  /** Desktop sessions grant individual documents, never a whole directory. */
  workspaceRoot: string | null;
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
  if (workspace) return resolveRealPath(workspace);
  if (file) return resolveRealPath(path.dirname(file));
  return resolveRealPath(process.cwd());
}

export function injectHtmlToken(html: string, token: string): string {
  const meta = `<meta name="${API_TOKEN_META}" content="${token}">`;
  if (html.includes("</head>")) {
    return html.replace("</head>", `${meta}</head>`);
  }
  return `${meta}${html}`;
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
  // Only SVG images and EventSource cannot supply the authentication header.
  if (req.method !== "GET" || (req.path !== "/asset" && req.path !== "/events")) return undefined;
  const query = req.query[API_TOKEN_QUERY];
  if (typeof query === "string" && query) return query;
  return undefined;
}

function tokenMatches(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function securityHeaders(config: LocalServerConfig) {
  const { devNonce, port } = config;
  const policy = [
    "default-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
    "script-src 'self'" + (devNonce ? ` 'nonce-${devNonce}'` : ""),
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' blob: data:",
    "worker-src 'self'",
    "connect-src 'self'" + (devNonce ? ` ws://127.0.0.1:${port} ws://localhost:${port} ws://[::1]:${port}` : ""),
  ].join("; ");
  return (req: Request, res: Response, next: NextFunction): void => {
    if (req.path.startsWith("/api/")) res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Frame-Options", "DENY");
    // Only the dedicated preview worker can fetch HTTPS images. The page stays local.
    res.setHeader("Content-Security-Policy", req.path === "/image-preview-worker.js"
      ? "default-src 'none'; connect-src https:; frame-ancestors 'none'"
      : policy);
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Content-Type-Options", "nosniff");
    next();
  };
}

/**
 * Image bytes from the document folder (including SVG) are served same-origin with the
 * editor. If one is opened as a page, it must not run script or load anything.
 */
export const ASSET_CONTENT_SECURITY_POLICY =
  "sandbox; default-src 'none'; img-src data:; style-src 'unsafe-inline'; frame-ancestors 'none'";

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
    if (!tokenMatches(token, config.token)) {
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

function parseRequestPath(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  return resolveRealPath(value);
}

export function requireDocumentPath(value: unknown, config: LocalServerConfig): string {
  const filePath = parseRequestPath(value);
  if (!filePath) {
    throw new RequestPathError(400, "file path is required");
  }
  if (!isDesignDocumentPath(filePath)) {
    throw new RequestPathError(400, `Document path must end with ${FILE_EXTENSION}`);
  }
  if (config.workspaceRoot) {
    try {
      return assertPathInside(filePath, config.workspaceRoot);
    } catch (error) {
      if (!(error instanceof PathJailError)) throw error;
    }
  }
  if (config.documents?.isAllowed(filePath) || config.recent?.includes(filePath)) {
    return filePath;
  }
  throw new RequestPathError(403, OUTSIDE_WORKSPACE_ERROR);
}

export class RequestPathError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "RequestPathError";
    this.status = status;
  }
}
