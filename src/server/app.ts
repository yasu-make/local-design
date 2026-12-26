import { prepareVectorize } from "../core/vectorize.js";
import { documentStamp, saveIfCurrent, StampConflict } from "./document-stamp.js";
import { publication, publishSelection } from "./editor-selection.js";
import { watch } from "chokidar";
import express from "express";
import path from "node:path";
import { DEFAULTS, TOOL_VERSION } from "../constants.js";
import { ExportPatternError } from "../core/export-batch.js";
import { ExportSelectionError } from "../core/export-bounds.js";
import { ExportSizeError } from "../core/export-size.js";
import { ExportCollisionError, ExportExistsError, ExportTargetError } from "../core/export-write.js";
import { AssetPathError, readLocalImage, resolveDocumentAssetPath } from "../core/images.js";
import { DocumentNotFoundError, loadDocumentFile } from "../core/io.js";
import { facesInFiles } from "../core/font-catalog.js";
import { BUNDLED_FONT_DIR } from "../core/fonts.js";
import { exportFaces } from "../core/text-fonts.js";
import { documentFontFiles, refreshDocumentTextMetrics } from "../core/text-measure.js";
import { resolveRealPath } from "../core/paths.js";
import {
  exportAllOp,
  exportPngOp,
  exportReviewOp,
  exportSvgOp,
  previewPngOp,
  previewVectorizeOp,
  VectorizeSizeError,
} from "../core/ops.js";
import { DocumentValidationError, parseDocument } from "../core/schema.js";
import { syncStyle } from "../core/style.js";
import { editorWarnings } from "./editor-warnings.js";
import { DocumentSessionStore } from "./document-session.js";
import {
  ExportDestinationStore,
  ExportHandleError,
  createNativeDialogRunner,
  nativeDialogSupport,
} from "./export-destination.js";
import { RecentFilesStore, defaultRecentPath } from "./recent-files.js";
import {
  ASSET_CONTENT_SECURITY_POLICY,
  apiCredentialGuard,
  hostOriginGuard,
  jsonWriteGuard,
  requireDocumentPath,
  RequestPathError,
  securityHeaders,
  type LocalServerConfig,
} from "./security.js";

export type { LocalServerConfig } from "./security.js";
export {
  createServerToken,
  injectHtmlToken,
  resolveWorkspaceRoot,
} from "./security.js";

/** Document fonts the browser can load (.ttf/.otf; it cannot load .ttc collections), by index. */
async function editorFontFiles(filePath: string): Promise<string[]> {
  return (await documentFontFiles(filePath)).filter((file) => /\.(ttf|otf)$/i.test(file));
}

/** One entry per family name of each document font, so the editor can register it with FontFace. */
async function editorFontFaces(filePath: string) {
  const files = await editorFontFiles(filePath);
  return facesInFiles(files).flatMap((face) =>
    face.families.map((family) => ({
      index: files.indexOf(face.file),
      family,
      weight: face.weight,
      style: face.italic ? "italic" : "normal",
    })),
  );
}

function dialogRunner(config: LocalServerConfig) {
  return config.dialogRunner ?? createNativeDialogRunner();
}

function destinationStore(config: LocalServerConfig): ExportDestinationStore {
  if (!config.destinations) {
    config.destinations = new ExportDestinationStore(dialogRunner(config));
  }
  return config.destinations;
}

function recentStore(config: LocalServerConfig): RecentFilesStore {
  if (!config.recent) {
    config.recent = new RecentFilesStore(config.recentPath ?? defaultRecentPath());
  }
  return config.recent;
}

function documentStore(config: LocalServerConfig): DocumentSessionStore {
  if (!config.documents) {
    config.documents = new DocumentSessionStore(dialogRunner(config), recentStore(config));
  }
  return config.documents;
}

function defaultExportDirectory(filePath: string): string {
  return path.dirname(filePath);
}

function sanitizeDefaultName(value: unknown, fallback: string): string {
  if (typeof value !== "string" || !value.trim()) return fallback;
  const base = path.basename(value.trim());
  return base && base !== "." && base !== ".." ? base : fallback;
}

export function createLocalApp(config: LocalServerConfig): express.Express {
  if (config.workspaceRoot) config.workspaceRoot = resolveRealPath(config.workspaceRoot);
  const app = express();
  app.disable("x-powered-by");
  app.use(securityHeaders(config));
  app.use(hostOriginGuard(config));
  app.use("/api", createApiRouter(config));
  // The bundled Inter faces, for the editor's @font-face (the same files export draws with).
  app.use("/fonts", express.static(BUNDLED_FONT_DIR, { index: false, fallthrough: false }));
  return app;
}

function createApiRouter(config: LocalServerConfig): express.Router {
  const router = express.Router();
  const destinations = destinationStore(config);
  const documents = documentStore(config);
  const recent = recentStore(config);
  router.use(apiCredentialGuard(config));
  router.use(jsonWriteGuard());
  router.use(express.json({ limit: "32mb" }));

  router.get("/health", (_req, res) => {
    res.json({ ok: true, name: "local-design", version: TOOL_VERSION });
  });

  router.get("/recent", async (_req, res) => {
    try {
      res.json({ files: await recent.entries() });
    } catch (error) {
      sendError(res, error);
    }
  });

  router.post("/document/new", async (req, res) => {
    try {
      const template = req.body?.template;
      if (template !== undefined && typeof template !== "string") {
        throw new RequestPathError(400, "template must be a string");
      }
      res.json(await documents.chooseNew({ defaultDirectory: dialogDirectory(req.body?.path, config), template }));
    } catch (error) {
      sendError(res, error);
    }
  });

  router.post("/document/import", async (req, res) => {
    try {
      const directory = path.join(path.dirname(config.recentPath ?? defaultRecentPath()), "imports");
      res.json(await documents.importCopy(parseDocument(req.body?.document), directory));
    } catch (error) {
      sendError(res, error);
    }
  });

  router.post("/document/open", async (req, res) => {
    try {
      res.json(await documents.chooseOpen({ defaultDirectory: dialogDirectory(req.body?.path, config) }));
    } catch (error) {
      sendError(res, error);
    }
  });

  router.post("/document/open-recent", async (req, res) => {
    try {
      if (typeof req.body?.path !== "string" || !req.body.path.trim()) {
        throw new RequestPathError(400, "file path is required");
      }
      res.json(await documents.openRecent(req.body.path));
    } catch (error) {
      sendError(res, error);
    }
  });

  router.post("/editor/selection", (req, res) => {
    try {
      const file = requireDocumentPath(req.body?.path, config);
      const body = publication.safeParse(req.body);
      if (!body.success) throw new RequestPathError(400, "Invalid selection");
      publishSelection(file, body.data, config.recentPath);
      res.sendStatus(204);
    } catch (error) {
      sendError(res, error);
    }
  });

  router.get("/document", async (req, res) => {
    try {
      const filePath = requireDocumentPath(req.query.file ?? req.query.path, config);
      const doc = syncStyle(await loadDocumentFile(filePath));
      const listed = req.query.watch === "1" ? undefined : await recent.record(filePath);
      res.json({ path: filePath, document: doc, stamp: documentStamp(doc), recent: listed });
    } catch (error) {
      sendError(res, error);
    }
  });

  router.put("/document", async (req, res) => {
    try {
      const filePath = requireDocumentPath(req.body?.path ?? req.query.file, config);
      const document = syncStyle(parseDocument(req.body.document));
      const measured = refreshDocumentTextMetrics(document, await documentFontFiles(filePath));
      await saveIfCurrent(filePath, document, req.body.baseStamp);
      const textMetrics = Object.fromEntries(
        measured.map((node) => [node.id, { metrics: node.metrics, width: node.width, height: node.height }]),
      );
      res.json({ path: filePath, revision: document.revision, stamp: documentStamp(parseDocument(document)), textMetrics });
    } catch (error) {
      sendError(res, error);
    }
  });

  router.get("/export/dialog", async (_req, res) => {
    try {
      const support = config.dialogSupport ?? (await nativeDialogSupport());
      res.json(support);
    } catch (error) {
      sendError(res, error);
    }
  });

  router.post("/export/choose-file", async (req, res) => {
    try {
      const filePath = requireDocumentPath(req.body?.path, config);
      const result = await destinations.choose("file", {
        defaultName: sanitizeDefaultName(req.body?.defaultName, "export.png"),
        defaultDirectory: defaultExportDirectory(filePath),
      });
      res.json(result);
    } catch (error) {
      sendError(res, error);
    }
  });

  router.post("/export/choose-folder", async (req, res) => {
    try {
      const filePath = requireDocumentPath(req.body?.path, config);
      const result = await destinations.choose("directory", {
        defaultDirectory: defaultExportDirectory(filePath),
      });
      res.json(result);
    } catch (error) {
      sendError(res, error);
    }
  });

  router.post("/export/preview", async (req, res) => {
    try {
      const filePath = requireDocumentPath(req.body?.path, config);
      const result = await previewPngOp(filePath, {
        frameId: req.body.frameId,
        ids: req.body.ids ?? req.body.nodeIds,
        size: req.body.size,
        transparent: req.body.transparent,
      });
      res.setHeader("X-Export-Width", String(result.size.width));
      res.setHeader("X-Export-Height", String(result.size.height));
      res.setHeader("X-Export-Scale", String(result.size.scale));
      res.setHeader("X-Export-Size", result.size.spec);
      res.type("image/png").send(result.png);
    } catch (error) {
      sendError(res, error);
    }
  });

  router.post("/export/review", async (req, res) => {
    try {
      const filePath = requireDocumentPath(req.body?.path, config);
      const result = await exportReviewOp(filePath, {
        frameId: optionalString(req.body.frameId),
        sizes: EDITOR_REVIEW_SIZES,
        grayscale: true,
      });
      res.setHeader("X-Export-Width", String(result.width));
      res.setHeader("X-Export-Height", String(result.height));
      res.type("image/png").send(result.png);
    } catch (error) {
      sendError(res, error);
    }
  });

  // Bound concurrent memory use even when multiple tabs request checks.
  let pendingWarnings = Promise.resolve();
  router.post("/warnings", (req, res) => {
    pendingWarnings = pendingWarnings.then(async () => {
      if (res.destroyed) return;
      const controller = new AbortController();
      res.once("close", () => controller.abort());
      try {
        const file = requireDocumentPath(req.body?.path, config);
        res.json(await editorWarnings(file, optionalString(req.body.frameId), controller.signal));
      } catch (error) {
        if (!controller.signal.aborted) sendError(res, error);
      }
    });
  });

  router.post("/export/png", async (req, res) => {
    try {
      const filePath = requireDocumentPath(req.body.path, config);
      const dest = destinations.require(req.body.handle, "file");
      const overwrite = dest.overwriteConfirmed || req.body.overwrite === true;
      const result = await exportPngOp(filePath, dest.path, {
        frameId: req.body.frameId,
        ids: req.body.ids ?? req.body.nodeIds,
        size: req.body.size,
        transparent: req.body.transparent,
        overwrite,
      });
      res.json(result);
    } catch (error) {
      sendError(res, error);
    }
  });

  router.post("/export/svg", async (req, res) => {
    try {
      const filePath = requireDocumentPath(req.body.path, config);
      const dest = destinations.require(req.body.handle, "file");
      const overwrite = dest.overwriteConfirmed || req.body.overwrite === true;
      const result = await exportSvgOp(filePath, dest.path, {
        frameId: req.body.frameId,
        ids: req.body.ids ?? req.body.nodeIds,
        transparent: req.body.transparent,
        overwrite,
      });
      res.json(result);
    } catch (error) {
      sendError(res, error);
    }
  });

  router.post("/export/all", async (req, res) => {
    try {
      const filePath = requireDocumentPath(req.body.path, config);
      const dest = destinations.require(req.body.handle, "directory");
      const result = await exportAllOp(filePath, {
        outDir: dest.path,
        formats: req.body.formats,
        sizes: req.body.sizes,
        frameIds: req.body.frameIds,
        pattern: req.body.pattern,
        transparent: req.body.transparent,
        overwrite: req.body.overwrite === true,
      });
      res.json(result);
    } catch (error) {
      sendError(res, error);
    }
  });

  router.post("/vectorize", async (req, res) => {
    try {
      const filePath = requireDocumentPath(req.body.path, config);
      const nodeId = typeof req.body.id === "string" ? req.body.id : "";
      if (!nodeId) {
        res.status(400).json({ error: "id is required" });
        return;
      }
      const { document, result } = await prepareVectorize(filePath, nodeId, {
        colors: optionalFiniteNumber(req.body.colors),
        detail: optionalFiniteNumber(req.body.detail),
        smooth: optionalFiniteNumber(req.body.smooth),
        removeBackground: Boolean(req.body.removeBackground),
      });
      await saveIfCurrent(filePath, document, req.body.baseStamp);
      res.json(result);
    } catch (error) {
      sendError(res, error);
    }
  });

  router.post("/vectorize/preview", async (req, res) => {
    try {
      const filePath = requireDocumentPath(req.body.path, config);
      const nodeId = typeof req.body.id === "string" ? req.body.id : "";
      if (!nodeId) {
        res.status(400).json({ error: "id is required" });
        return;
      }
      const result = await previewVectorizeOp(filePath, nodeId, {
        colors: optionalFiniteNumber(req.body.colors),
        detail: optionalFiniteNumber(req.body.detail),
        smooth: optionalFiniteNumber(req.body.smooth),
        removeBackground: Boolean(req.body.removeBackground),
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
      res.setHeader("Content-Security-Policy", ASSET_CONTENT_SECURITY_POLICY);
      res.type(image.mime).send(image.bytes);
    } catch (error) {
      sendError(res, error);
    }
  });

  router.get("/fonts", async (req, res) => {
    try {
      const filePath = requireDocumentPath(req.query.file ?? req.query.path, config);
      res.json({ faces: await editorFontFaces(filePath) });
    } catch (error) {
      sendError(res, error);
    }
  });

  // Family names export can draw (bundled Inter, document fonts, system fonts), for the font field's suggestions.
  router.get("/font-families", async (req, res) => {
    try {
      const filePath = requireDocumentPath(req.query.file ?? req.query.path, config);
      const faces = exportFaces(await documentFontFiles(filePath)).filter((face) => face.outlines);
      res.json({ families: [...new Set(faces.flatMap((face) => face.families))] });
    } catch (error) {
      sendError(res, error);
    }
  });

  router.get("/font", async (req, res) => {
    try {
      const filePath = requireDocumentPath(req.query.file ?? req.query.path, config);
      const files = await editorFontFiles(filePath);
      const index = Number(req.query.index);
      const file = Number.isInteger(index) ? files[index] : undefined;
      if (!file) {
        res.status(404).json({ error: "Font not found" });
        return;
      }
      res.setHeader("Content-Security-Policy", ASSET_CONTENT_SECURITY_POLICY);
      res.type(path.extname(file).toLowerCase() === ".otf" ? "font/otf" : "font/ttf").sendFile(file, { dotfiles: "allow" }, (error) => {
        if (error && !res.headersSent) res.status(404).json({ error: "Font not found" });
      });
    } catch (error) {
      sendError(res, error);
    }
  });

  router.get("/events", (req, res) => {
    try {
      const files = req.query.file ?? req.query.path;
      const paths = new Set((Array.isArray(files) ? files : [files]).map(file => requireDocumentPath(file, config)));
      res.setHeader("Content-Type", "text/event-stream");
      res.setHeader("Cache-Control", "no-cache");
      res.setHeader("Connection", "keep-alive");
      res.flushHeaders();

      const dirs = new Set([...paths].map(file => path.dirname(file)));
      const timers = new Map<string, NodeJS.Timeout>();
      const watcher = watch([...dirs], {
        ignoreInitial: true, depth: 0,
        ignored: candidate => !dirs.has(path.resolve(candidate)) && !paths.has(path.resolve(candidate)),
      });
      const emit = (type: string, file: string) => {
        if (!res.destroyed) res.write(`data: ${JSON.stringify({ type, path: file, at: Date.now() })}\n\n`);
      };
      watcher.on("error", () => res.end());
      watcher.once("ready", () => paths.forEach(file => emit("ready", file)));
      watcher.on("all", (_event, changed) => {
        const file = path.resolve(changed);
        if (!paths.has(file)) return;
        clearTimeout(timers.get(file));
        timers.set(file, setTimeout(() => emit("changed", file), DEFAULTS.watchDebounceMs));
      });
      res.once("close", () => {
        watcher.removeAllListeners();
        timers.forEach(timer => clearTimeout(timer));
        void watcher.close();
      });
    } catch (error) {
      sendError(res, error);
    }
  });

  return router;
}

function dialogDirectory(currentPath: unknown, config: LocalServerConfig): string | undefined {
  if (typeof currentPath === "string" && currentPath.trim()) {
    try {
      return path.dirname(requireDocumentPath(currentPath, config));
    } catch {
      /* fall through */
    }
  }
  return config.workspaceRoot ?? undefined;
}

/** Sizes in the export dialog's small-size preview (plus a gray copy of the second). */
const EDITOR_REVIEW_SIZES = ["320w", "160w"];

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" && value ? value : undefined;
}

function optionalFiniteNumber(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

function sendError(res: express.Response, error: unknown): void {
  if (error instanceof StampConflict) {
    res.status(409).json({ error: error.message, stamp: error.stamp });
    return;
  }
  if (error instanceof RequestPathError || error instanceof ExportHandleError) {
    res.status(error.status).json({ error: error.message });
    return;
  }
  if (error instanceof ExportExistsError) {
    res.status(409).json({
      error: error.message,
      code: "exists",
      files: error.files.map((file) => path.basename(file)),
    });
    return;
  }
  if (error instanceof AssetPathError) {
    res.status(403).json({ error: error.message });
    return;
  }
  if (error instanceof DocumentNotFoundError) {
    res.status(404).json({ error: withFileName(error.message) });
    return;
  }
  if (error && typeof error === "object" && "code" in error && (error as NodeJS.ErrnoException).code === "ENOENT") {
    res.status(404).json({ error: "File not found" });
    return;
  }
  if (isInputError(error)) {
    res.status(400).json({ error: withFileName(error.message) });
    return;
  }
  console.error(error);
  res.status(500).json({ error: SERVER_ERROR });
}

const SERVER_ERROR = "Server error. See terminal.";

const INPUT_ERRORS = [
  DocumentValidationError,
  VectorizeSizeError,
  ExportSizeError,
  ExportSelectionError,
  ExportPatternError,
  ExportCollisionError,
  ExportTargetError,
];

/** Bad input, safe to show. Core also rejects input with a plain Error; fs errors and bugs stay in the terminal. */
function isInputError(error: unknown): error is Error {
  if (!(error instanceof Error) || "code" in error) return false;
  return error.constructor === Error || INPUT_ERRORS.some((type) => error instanceof type);
}

/** Core messages that end in a document path; the editor gets the file name only. */
function withFileName(message: string): string {
  const match = /^(File not found: |Invalid JSON in )(.+)$/.exec(message);
  return match ? match[1] + path.basename(match[2]) : message;
}
