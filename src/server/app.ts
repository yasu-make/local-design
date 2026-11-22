import { watch, type FSWatcher } from "chokidar";
import express from "express";
import path from "node:path";
import { DEFAULTS, TOOL_VERSION } from "../constants.js";
import { createEmptyDocument } from "../core/document.js";
import { resolveImagePath } from "../core/images.js";
import { loadDocumentFile, saveDocumentFile, serializeDocument } from "../core/io.js";
import { exportAllOp, exportPngOp, exportSvgOp } from "../core/ops.js";
import { parseDocument, formatValidationError } from "../core/schema.js";
import type { DesignDocument } from "../core/types.js";

export function createApiRouter(): express.Router {
  const router = express.Router();
  router.use(express.json({ limit: "32mb" }));

  router.get("/health", (_req, res) => {
    res.json({ ok: true, name: "local-design", version: TOOL_VERSION });
  });

  router.get("/document", async (req, res) => {
    const filePath = requiredPath(req.query.file ?? req.query.path);
    if (!filePath) {
      res.status(400).json({ error: "file query is required" });
      return;
    }
    try {
      const doc = await loadOrCreate(filePath);
      res.json({ path: filePath, document: doc });
    } catch (error) {
      res.status(400).json({ error: formatValidationError(error) });
    }
  });

  router.put("/document", async (req, res) => {
    const filePath = requiredPath(req.body?.path ?? req.query.file);
    if (!filePath) {
      res.status(400).json({ error: "path is required" });
      return;
    }
    try {
      const document = parseDocument(req.body.document);
      await saveDocumentFile(filePath, document);
      res.json({ path: filePath, revision: document.revision });
    } catch (error) {
      res.status(400).json({ error: formatValidationError(error) });
    }
  });

  router.post("/export/png", async (req, res) => {
    try {
      const result = await exportPngOp(req.body.path, req.body.outPath, {
        frameId: req.body.frameId,
        nodeIds: req.body.nodeIds,
        scale: req.body.scale,
        transparent: req.body.transparent,
      });
      res.json(result);
    } catch (error) {
      res.status(400).json({ error: formatValidationError(error) });
    }
  });

  router.post("/export/svg", async (req, res) => {
    try {
      const result = await exportSvgOp(req.body.path, req.body.outPath, {
        frameId: req.body.frameId,
        nodeIds: req.body.nodeIds,
        transparent: req.body.transparent,
      });
      res.json(result);
    } catch (error) {
      res.status(400).json({ error: formatValidationError(error) });
    }
  });

  router.post("/export/all", async (req, res) => {
    try {
      const result = await exportAllOp(req.body.path, {
        outDir: req.body.outDir,
        formats: req.body.formats,
        scales: req.body.scales,
        frameIds: req.body.frameIds,
        pattern: req.body.pattern,
        transparent: req.body.transparent,
      });
      res.json(result);
    } catch (error) {
      res.status(400).json({ error: formatValidationError(error) });
    }
  });

  router.get("/asset", async (req, res) => {
    const filePath = requiredPath(req.query.file ?? req.query.path);
    const src = typeof req.query.src === "string" ? req.query.src : "";
    if (!filePath || !src) {
      res.status(400).json({ error: "file and src are required" });
      return;
    }
    try {
      const resolved = resolveImagePath(src, filePath);
      if (resolved.startsWith("data:") || /^(https?:|file:)/i.test(resolved)) {
        res.status(400).json({ error: "src must be a local path" });
        return;
      }
      res.sendFile(resolved);
    } catch (error) {
      res.status(400).json({ error: formatValidationError(error) });
    }
  });

  router.get("/events", (req, res) => {
    const filePath = requiredPath(req.query.file ?? req.query.path);
    if (!filePath) {
      res.status(400).json({ error: "file query is required" });
      return;
    }
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders();
    res.write(`data: ${JSON.stringify({ type: "ready", path: filePath })}\n\n`);

    let timer: NodeJS.Timeout | undefined;
    const dir = path.dirname(filePath);
    const base = path.basename(filePath);
    const watcher: FSWatcher = watch(dir, { ignoreInitial: true, depth: 0 });
    const emit = () => {
      res.write(`data: ${JSON.stringify({ type: "changed", path: filePath, at: Date.now() })}\n\n`);
    };
    watcher.on("all", (_event, changed) => {
      if (!changed || path.basename(changed) !== base) return;
      clearTimeout(timer);
      timer = setTimeout(emit, DEFAULTS.watchDebounceMs);
    });
    req.on("close", () => {
      clearTimeout(timer);
      void watcher.close();
    });
  });

  return router;
}

function requiredPath(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  return path.resolve(value);
}

async function loadOrCreate(filePath: string): Promise<DesignDocument> {
  try {
    return await loadDocumentFile(filePath);
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("File not found")) {
      const doc = createEmptyDocument(path.basename(filePath, ".design.json") || DEFAULTS.untitled);
      await saveDocumentFile(filePath, doc);
      return doc;
    }
    throw error;
  }
}

export { serializeDocument };
