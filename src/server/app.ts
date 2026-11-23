import { watch, type FSWatcher } from "chokidar";
import express from "express";
import path from "node:path";
import { DEFAULTS, TOOL_VERSION } from "../constants.js";
import { AssetPathError, readLocalImage, resolveDocumentAssetPath } from "../core/images.js";
import { loadDocumentFile, saveDocumentFile, serializeDocument } from "../core/io.js";
import { exportAllOp, exportPngOp, exportSvgOp } from "../core/ops.js";
import { formatValidationError, parseDocument } from "../core/schema.js";
import {
  apiCredentialGuard,
  hostOriginGuard,
  jsonWriteGuard,
  requireDocumentPath,
  requireWorkspaceOutputPath,
  RequestPathError,
  type LocalServerConfig,
} from "./security.js";

export type { LocalServerConfig } from "./security.js";
export {
  createServerToken,
  injectHtmlToken,
  resolveWorkspaceRoot,
} from "./security.js";

export function createLocalApp(config: LocalServerConfig): express.Express {
  const app = express();
  app.disable("x-powered-by");
  app.use(hostOriginGuard(config));
  app.use("/api", createApiRouter(config));
  return app;
}

export function createApiRouter(config: LocalServerConfig): express.Router {
  const router = express.Router();
  router.use(apiCredentialGuard(config));
  router.use(jsonWriteGuard());
  router.use(express.json({ limit: "32mb" }));

  router.get("/health", (_req, res) => {
    res.json({ ok: true, name: "local-design", version: TOOL_VERSION });
  });

  router.get("/document", async (req, res) => {
    try {
      const filePath = requireDocumentPath(req.query.file ?? req.query.path, config);
      const doc = await loadDocumentFile(filePath);
      res.json({ path: filePath, document: doc });
    } catch (error) {
      sendError(res, error);
    }
  });

  router.put("/document", async (req, res) => {
    try {
      const filePath = requireDocumentPath(req.body?.path ?? req.query.file, config);
      const document = parseDocument(req.body.document);
      await saveDocumentFile(filePath, document);
      res.json({ path: filePath, revision: document.revision });
    } catch (error) {
      sendError(res, error);
    }
  });

  router.post("/export/png", async (req, res) => {
    try {
      const filePath = requireDocumentPath(req.body.path, config);
      const outPath = requireWorkspaceOutputPath(req.body.outPath, config);
      const result = await exportPngOp(filePath, outPath, {
        frameId: req.body.frameId,
        ids: req.body.ids ?? req.body.nodeIds,
        scale: req.body.scale,
        transparent: req.body.transparent,
      });
      res.json(result);
    } catch (error) {
      sendError(res, error);
    }
  });

  router.post("/export/svg", async (req, res) => {
    try {
      const filePath = requireDocumentPath(req.body.path, config);
      const outPath = requireWorkspaceOutputPath(req.body.outPath, config);
      const result = await exportSvgOp(filePath, outPath, {
        frameId: req.body.frameId,
        ids: req.body.ids ?? req.body.nodeIds,
        transparent: req.body.transparent,
      });
      res.json(result);
    } catch (error) {
      sendError(res, error);
    }
  });

  router.post("/export/all", async (req, res) => {
    try {
      const filePath = requireDocumentPath(req.body.path, config);
      const outDir = requireWorkspaceOutputPath(req.body.outDir, config);
      const result = await exportAllOp(filePath, {
        outDir,
        formats: req.body.formats,
        scales: req.body.scales,
        frameIds: req.body.frameIds,
        pattern: req.body.pattern,
        transparent: req.body.transparent,
      });
      res.json(result);
    } catch (error) {
      sendError(res, error);
    }
  });

  router.get("/asset", async (req, res) => {
    try {
      const filePath = requireDocumentPath(req.query.file ?? req.query.path, config);
      const src = typeof req.query.src === "string" ? req.query.src : "";
      if (!src) {
        res.status(400).json({ error: "file and src are required" });
        return;
      }
      const resolved = resolveDocumentAssetPath(src, filePath);
      const image = await readLocalImage(resolved);
      res.type(image.mime).send(image.bytes);
    } catch (error) {
      sendError(res, error);
    }
  });

  router.get("/events", (req, res) => {
    try {
      const filePath = requireDocumentPath(req.query.file ?? req.query.path, config);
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
    } catch (error) {
      sendError(res, error);
    }
  });

  return router;
}

function sendError(res: express.Response, error: unknown): void {
  if (error instanceof RequestPathError) {
    res.status(error.status).json({ error: error.message });
    return;
  }
  if (error instanceof AssetPathError) {
    res.status(403).json({ error: error.message });
    return;
  }
  if (error instanceof Error && error.message.startsWith("File not found")) {
    res.status(404).json({ error: error.message });
    return;
  }
  if (error && typeof error === "object" && "code" in error && (error as NodeJS.ErrnoException).code === "ENOENT") {
    res.status(404).json({ error: "File not found" });
    return;
  }
  res.status(400).json({ error: formatValidationError(error) });
}

export { serializeDocument };
