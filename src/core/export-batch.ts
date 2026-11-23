import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { DEFAULTS } from "../constants.js";
import { listFrames, requireFrame } from "./document.js";
import { embedFrameImages } from "./images.js";
import { exportFramePng } from "./png.js";
import { resolveDocumentPath } from "./io.js";
import { unchangedSincePrevious } from "./export-hash.js";
import { isPathInside } from "./paths.js";
import { frameToSvg } from "./svg.js";
import type { BatchExportOptions, DesignDocument, DesignWarning, Frame } from "./types.js";
import { layoutWarnings } from "./warnings.js";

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
  tokens: { name: string; id: string; scale: number; ext: string; index: number },
): string {
  return pattern
    .replaceAll("{name}", sanitizeFileToken(tokens.name))
    .replaceAll("{id}", sanitizeFileToken(tokens.id))
    .replaceAll("{scale}", String(tokens.scale))
    .replaceAll("{ext}", tokens.ext)
    .replaceAll("{index}", String(tokens.index));
}

export interface BatchExportFile {
  frameId: string;
  name: string;
  scale: number;
  format: "png" | "svg";
  outPath: string;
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

export async function exportAllFrames(
  doc: DesignDocument,
  options: BatchExportOptions & { documentPath?: string },
): Promise<BatchExportResult> {
  const outDir = resolveDocumentPath(options.outDir);
  await mkdir(outDir, { recursive: true });
  const formats = options.formats?.length ? options.formats : (["png"] as Array<"png" | "svg">);
  const scales = options.scales?.length ? options.scales : [1];
  const pattern = options.pattern ?? DEFAULTS.exportPattern;
  assertSafeExportPattern(pattern);
  const listed = listFrames(doc);
  const frames: Frame[] = options.frameIds?.length
    ? options.frameIds.map((id) => requireFrame(doc, id))
    : listed.map((item) => item.frame);
  const files: BatchExportResult["files"] = [];
  const seen = new Set<string>();
  const warnings: DesignWarning[] = [];
  for (const warning of frames.flatMap((frame) => layoutWarnings(frame))) {
    const key = warningKey(warning);
    if (seen.has(key)) continue;
    seen.add(key);
    warnings.push(warning);
  }
  let index = 0;
  for (const frame of frames) {
    const prepared = options.documentPath
      ? await embedFrameImages(frame, options.documentPath, options.assetRoots)
      : frame;
    for (const format of formats) {
      const formatScales = format === "svg" ? [1] : scales;
      for (const scale of formatScales) {
        const fileName = applyExportPattern(pattern, {
          name: frame.name,
          id: frame.id,
          scale,
          ext: format,
          index,
        });
        const outPath = path.resolve(outDir, fileName);
        if (path.isAbsolute(fileName) || fileName.includes("..") || !isPathInside(outPath, outDir, true)) {
          throw new ExportPatternError(`Export path escapes output directory: ${fileName}`);
        }
        await mkdir(path.dirname(outPath), { recursive: true });
        let unchanged = false;
        if (format === "svg") {
          const svg = frameToSvg(prepared, { transparent: options.transparent });
          unchanged = await unchangedSincePrevious(outPath, svg);
          await writeFile(outPath, svg, "utf8");
        } else {
          const png = exportFramePng(prepared, {
            scale,
            transparent: options.transparent,
          });
          unchanged = await unchangedSincePrevious(outPath, png);
          await writeFile(outPath, png);
        }
        files.push({ frameId: frame.id, name: frame.name, scale, format, outPath, unchangedSincePrevious: unchanged });
        index += 1;
      }
    }
  }
  return {
    files,
    warnings,
    unchangedSincePrevious: files.length > 0 && files.every((file) => file.unchangedSincePrevious),
  };
}
