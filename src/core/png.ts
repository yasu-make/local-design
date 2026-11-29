import { writeFile } from "node:fs/promises";
import { Resvg } from "@resvg/resvg-js";
import { requireFrame } from "./document.js";
import { exportCanvasBox } from "./export-bounds.js";
import { isExportTransparent } from "./export-flags.js";
import { DEFAULT_EXPORT_SIZE, resolveExportSize, type ResolvedExportSize } from "./export-size.js";
import { prepareFrameForExport } from "./export-prepare.js";
import { frameToSvg } from "./svg.js";
import type { DesignDocument, Frame } from "./types.js";

export { isExportTransparent } from "./export-flags.js";

export interface PngExportOptions {
  frameId?: string;
  nodeIds?: string[];
  size?: string;
  transparent?: boolean;
  documentPath?: string;
  assetRoots?: string[];
  /** Extra .ttf/.otf files for resvg (document-local fonts). */
  fontFiles?: string[];
}

export interface PngExportResult {
  png: Buffer;
  size: ResolvedExportSize;
}

/**
 * Scanning system fonts costs ~150ms per render on a typical desktop, far more than
 * drawing the shapes. Only pay it when the SVG has a <text> element. (resvg does not draw
 * text inside nested SVG images, so those never need the font database.)
 */
export function svgNeedsFonts(svg: string): boolean {
  return svg.includes("<text");
}

export function rasterizeSvg(svg: string, scale = 1, background?: string, fontFiles: string[] = []): Buffer {
  const needsFonts = svgNeedsFonts(svg);
  const resvg = new Resvg(svg, {
    fitTo: { mode: "zoom", value: scale },
    background,
    font: {
      loadSystemFonts: needsFonts,
      fontFiles: needsFonts ? fontFiles : [],
      defaultFontFamily: "sans-serif",
    },
  });
  return Buffer.from(resvg.render().asPng());
}

export function exportFramePngResult(frame: Frame, options: PngExportOptions = {}): PngExportResult {
  const selection = Boolean(options.nodeIds?.length);
  const canvas = exportCanvasBox(frame, options.nodeIds);
  const resolved = resolveExportSize(options.size ?? DEFAULT_EXPORT_SIZE, canvas.width, canvas.height);
  const transparent = selection || isExportTransparent(frame, options.transparent);
  const svg = frameToSvg(frame, {
    transparent,
    selectionOnly: options.nodeIds,
    documentPath: options.documentPath,
    imageHrefMode: "embed",
  });
  const background = transparent ? undefined : (frame.fill ?? undefined);
  const png = rasterizeSvg(svg, resolved.scale, background, options.fontFiles);
  return { png, size: resolved };
}

export function exportFramePng(frame: Frame, options: PngExportOptions = {}): Buffer {
  return exportFramePngResult(frame, options).png;
}

export async function exportFramePngAsync(frame: Frame, options: PngExportOptions = {}): Promise<Buffer> {
  const prepared = await prepareFrameForExport(frame, options.documentPath, options.assetRoots);
  return exportFramePng(prepared.frame, { ...options, documentPath: undefined, fontFiles: prepared.fontFiles });
}

export function exportDocumentPng(doc: DesignDocument, options: PngExportOptions = {}): Buffer {
  const frame = requireFrame(doc, options.frameId);
  return exportFramePng(frame, options);
}

export async function exportDocumentPngAsync(doc: DesignDocument, options: PngExportOptions = {}): Promise<Buffer> {
  const frame = requireFrame(doc, options.frameId);
  return exportFramePngAsync(frame, options);
}

export async function writePngFile(outPath: string, png: Buffer): Promise<void> {
  await writeFile(outPath, png);
}

/** The PNG scaled down to at most maxWidth wide (alpha kept); returned as is when already small. */
export function downscalePng(png: Buffer, width: number, height: number, maxWidth: number): Buffer {
  if (width <= maxWidth) return png;
  const outHeight = Math.max(1, Math.round((height * maxWidth) / width));
  const href = `data:image/png;base64,${png.toString("base64")}`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${maxWidth}" height="${outHeight}"><image href="${href}" width="${maxWidth}" height="${outHeight}" preserveAspectRatio="none"/></svg>`;
  return rasterizeSvg(svg, 1);
}
