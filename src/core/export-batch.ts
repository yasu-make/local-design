import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { DEFAULTS } from "../constants.js";
import { listFrames, requireFrame } from "./document.js";
import { prepareFrameForExport } from "./export-prepare.js";
import { syncInstances } from "./components.js";
import { DEFAULT_EXPORT_SIZE, DEFAULT_EXPORT_SIZES, formatExportNumber, parseExportSizeList, resolveExportSize } from "./export-size.js";
import { ExportCollisionError, assertWritableFiles } from "./export-write.js";
import { exportFramePngResult } from "./png.js";
import { resolveDocumentPath } from "./io.js";
import { unchangedSincePrevious } from "./export-hash.js";
import { isPathInside, resolveRealPath } from "./paths.js";
import { frameToSvg } from "./svg.js";
import type { BatchExportOptions, DesignDocument, DesignWarning, Frame } from "./types.js";
import { exportWarnings } from "./text-warnings.js";

export class ExportPatternError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ExportPatternError";
  }
}

export function assertSafeExportPattern(pattern: string): void {
  if (!pattern.trim()) {
    throw new ExportPatternError("Export pattern is empty");
  }
  if (path.isAbsolute(pattern) || pattern.includes("..")) {
    throw new ExportPatternError("Export pattern must be a relative path without '..'");
  }
}

export function sanitizeFileToken(value: string): string {
  const cleaned = value.replace(/[<>:"/\\|?*]/g, "_").replace(/\s+/g, " ").trim();
  return cleaned.length ? cleaned : "frame";
}

export function applyExportPattern(
  pattern: string,
  tokens: { name: string; id: string; size: string; scale: number; ext: string; index: number },
): string {
  return pattern
    .replaceAll("{name}", sanitizeFileToken(tokens.name))
    .replaceAll("{id}", sanitizeFileToken(tokens.id))
    .replaceAll("{size}", sanitizeFileToken(tokens.size))
    .replaceAll("{scale}", formatExportNumber(tokens.scale))
    .replaceAll("{ext}", tokens.ext)
    .replaceAll("{index}", String(tokens.index));
}

export interface BatchExportFile {
  frameId: string;
  name: string;
  size: string;
  scale: number;
  format: "png" | "svg";
  outPath: string;
  width?: number;
  height?: number;
  unchangedSincePrevious: boolean;
}

export interface BatchExportResult {
  files: BatchExportFile[];
  warnings: DesignWarning[];
  unchangedSincePrevious: boolean;
}

function warningKey(warning: DesignWarning): string {
  return JSON.stringify(warning);
}

interface PlannedFile {
  frame: Frame;
  prepared: Frame;
  fontFiles: string[];
  format: "png" | "svg";
  sizeSpec: string;
  scale: number;
  width?: number;
  height?: number;
  fileName: string;
  outPath: string;
}

export async function exportAllFrames(
  doc: DesignDocument,
  options: BatchExportOptions & { documentPath?: string },
): Promise<BatchExportResult> {
  const outDir = resolveDocumentPath(options.outDir);
  await mkdir(outDir, { recursive: true });
  const formats = options.formats?.length ? options.formats : (["png"] as Array<"png" | "svg">);
  const parsedSizes = parseExportSizeList(options.sizes, [...DEFAULT_EXPORT_SIZES]);
  const pattern = options.pattern ?? DEFAULTS.exportPattern;
  assertSafeExportPattern(pattern);
  syncInstances(doc);
  const listed = listFrames(doc);
  const frames: Frame[] = options.frameIds?.length
    ? options.frameIds.map((id) => requireFrame(doc, id))
    : listed.map((item) => item.frame);
  const warnings: DesignWarning[] = [];
  const seenWarnings = new Set<string>();
  const preparedFrames = new Map<string, Awaited<ReturnType<typeof prepareFrameForExport>>>();
  for (const frame of frames) {
    if (!preparedFrames.has(frame.id)) {
      preparedFrames.set(frame.id, await prepareFrameForExport(frame, options.documentPath, options.assetRoots));
    }
  }
  for (const warning of frames.flatMap((frame) => {
    const prepared = preparedFrames.get(frame.id)!;
    return exportWarnings(prepared.frame, prepared.fontFiles);
  })) {
    const key = warningKey(warning);
    if (seenWarnings.has(key)) continue;
    seenWarnings.add(key);
    warnings.push(warning);
  }

  const planned: PlannedFile[] = [];
  const seenPaths = new Set<string>();
  let index = 0;
  for (const frame of frames) {
    const { frame: prepared, fontFiles } = preparedFrames.get(frame.id)!;
    for (const format of formats) {
      if (format === "svg") {
        const fileName = applyExportPattern(pattern, {
          name: frame.name,
          id: frame.id,
          size: DEFAULT_EXPORT_SIZE,
          scale: 1,
          ext: format,
          index,
        });
        const outPath = resolveRealPath(path.join(outDir, fileName));
        if (path.isAbsolute(fileName) || fileName.includes("..") || !isPathInside(outPath, outDir, true)) {
          throw new ExportPatternError(`Export path escapes output directory: ${fileName}`);
        }
        if (seenPaths.has(outPath)) {
          throw new ExportCollisionError(`Duplicate export filename: ${fileName}`);
        }
        seenPaths.add(outPath);
        planned.push({
          frame,
          prepared,
          fontFiles,
          format,
          sizeSpec: DEFAULT_EXPORT_SIZE,
          scale: 1,
          fileName,
          outPath,
        });
        index += 1;
        continue;
      }
      for (const parsed of parsedSizes) {
        const resolved = resolveExportSize(parsed, frame.width, frame.height);
        const fileName = applyExportPattern(pattern, {
          name: frame.name,
          id: frame.id,
          size: resolved.spec,
          scale: resolved.scale,
          ext: format,
          index,
        });
        const outPath = resolveRealPath(path.join(outDir, fileName));
        if (path.isAbsolute(fileName) || fileName.includes("..") || !isPathInside(outPath, outDir, true)) {
          throw new ExportPatternError(`Export path escapes output directory: ${fileName}`);
        }
        if (seenPaths.has(outPath)) {
          throw new ExportCollisionError(`Duplicate export filename: ${fileName}`);
        }
        seenPaths.add(outPath);
        planned.push({
          frame,
          prepared,
          fontFiles,
          format,
          sizeSpec: resolved.spec,
          scale: resolved.scale,
          width: resolved.width,
          height: resolved.height,
          fileName,
          outPath,
        });
        index += 1;
      }
    }
  }

  await assertWritableFiles(
    planned.map((item) => item.outPath),
    options.overwrite !== false,
  );

  const files: BatchExportResult["files"] = [];
  for (const item of planned) {
    await mkdir(path.dirname(item.outPath), { recursive: true });
    let unchanged = false;
    if (item.format === "svg") {
      const svg = frameToSvg(item.prepared, { transparent: options.transparent });
      unchanged = await unchangedSincePrevious(item.outPath, svg);
      await writeFile(item.outPath, svg, "utf8");
      files.push({
        frameId: item.frame.id,
        name: item.frame.name,
        size: item.sizeSpec,
        scale: item.scale,
        format: "svg",
        outPath: item.outPath,
        unchangedSincePrevious: unchanged,
      });
    } else {
      const result = exportFramePngResult(item.prepared, {
        size: item.sizeSpec,
        transparent: options.transparent,
        fontFiles: item.fontFiles,
      });
      unchanged = await unchangedSincePrevious(item.outPath, result.png);
      await writeFile(item.outPath, result.png);
      files.push({
        frameId: item.frame.id,
        name: item.frame.name,
        size: result.size.spec,
        scale: result.size.scale,
        format: "png",
        outPath: item.outPath,
        width: result.size.width,
        height: result.size.height,
        unchangedSincePrevious: unchanged,
      });
    }
  }
  return {
    files,
    warnings,
    unchangedSincePrevious: files.length > 0 && files.every((file) => file.unchangedSincePrevious),
  };
}
