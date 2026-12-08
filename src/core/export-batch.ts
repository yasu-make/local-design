import { mkdir } from "node:fs/promises";
import path from "node:path";
import { DEFAULTS } from "../constants.js";
import { listFrames, requireFrame } from "./document.js";
import { prepareFrameForExport } from "./export-prepare.js";
import { syncDocument } from "./components.js";
import {
  DEFAULT_EXPORT_SIZE,
  DEFAULT_EXPORT_SIZES,
  formatExportNumber,
  parseExportSizeList,
  resolveExportSize,
  type ResolvedExportSize,
} from "./export-size.js";
import { ExportCollisionError, assertWritableFiles } from "./export-write.js";
import { framePngSource, rasterizeSvg } from "./png.js";
import { resolveDocumentPath, writeFiles } from "./io.js";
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
  format: "png" | "svg";
  /** PNG only: the size to draw at. */
  size?: ResolvedExportSize;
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
  syncDocument(doc);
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
  for (const frame of frames) {
    for (const format of formats) {
      const sizes = format === "svg" ? [undefined] : parsedSizes.map((parsed) => resolveExportSize(parsed, frame.width, frame.height));
      for (const size of sizes) {
        const fileName = applyExportPattern(pattern, {
          name: frame.name,
          id: frame.id,
          size: size?.spec ?? DEFAULT_EXPORT_SIZE,
          scale: size?.scale ?? 1,
          ext: format,
          index: planned.length,
        });
        const outPath = resolveRealPath(path.join(outDir, fileName));
        if (path.isAbsolute(fileName) || fileName.includes("..") || !isPathInside(outPath, outDir, true)) {
          throw new ExportPatternError(`Export path escapes output directory: ${fileName}`);
        }
        if (seenPaths.has(outPath)) {
          throw new ExportCollisionError(`Duplicate export filename: ${fileName}`);
        }
        seenPaths.add(outPath);
        planned.push({ frame, format, size, outPath });
      }
    }
  }

  await assertWritableFiles(
    planned.map((item) => item.outPath),
    options.overwrite !== false,
  );

  // Planned files come frame by frame, so the last frame's PNG source serves all its sizes.
  let source: { frameId: string; svg: string; background?: string } | undefined;
  const files: BatchExportResult["files"] = [];
  const writes: Array<{ path: string; data: string | Buffer }> = [];
  for (const { frame, format, size, outPath } of planned) {
    const { frame: prepared, fontFiles } = preparedFrames.get(frame.id)!;
    let data: string | Buffer;
    if (size) {
      if (source?.frameId !== frame.id) source = { frameId: frame.id, ...framePngSource(prepared, { transparent: options.transparent }) };
      data = rasterizeSvg(source.svg, size.scale, source.background, fontFiles);
    } else {
      data = frameToSvg(prepared, { transparent: options.transparent });
    }
    writes.push({ path: outPath, data });
    files.push({
      frameId: frame.id,
      name: frame.name,
      size: size?.spec ?? DEFAULT_EXPORT_SIZE,
      scale: size?.scale ?? 1,
      format,
      outPath,
      ...(size && { width: size.width, height: size.height }),
      unchangedSincePrevious: await unchangedSincePrevious(outPath, data),
    });
  }
  await writeFiles(writes);
  return {
    files,
    warnings,
    unchangedSincePrevious: files.length > 0 && files.every((file) => file.unchangedSincePrevious),
  };
}
