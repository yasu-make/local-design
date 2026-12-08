import { Resvg } from "@resvg/resvg-js";
import { requireFrame } from "./document.js";
import { exportCanvasBox } from "./export-bounds.js";
import { isExportTransparent } from "./export-flags.js";
import { DEFAULT_EXPORT_SIZE, resolveExportSize, type ResolvedExportSize } from "./export-size.js";
import { prepareFrameForExport } from "./export-prepare.js";
import { resvgFontOptions } from "./fonts.js";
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

export function rasterizeSvg(svg: string, scale = 1, background?: string, fontFiles: string[] = []): Buffer {
  const resvg = new Resvg(svg, {
    fitTo: { mode: "zoom", value: scale },
    background,
    font: resvgFontOptions(svg, fontFiles),
  });
  return Buffer.from(resvg.render().asPng());
}

/** The SVG and background resvg draws for a PNG export of `frame`, ready to rasterize at any scale. */
export function framePngSource(frame: Frame, options: Pick<PngExportOptions, "nodeIds" | "transparent" | "documentPath"> = {}) {
  const selection = Boolean(options.nodeIds?.length);
  const transparent = selection || isExportTransparent(frame, options.transparent);
  const svg = frameToSvg(frame, {
    transparent,
    selectionOnly: options.nodeIds,
    documentPath: options.documentPath,
    imageHrefMode: "embed",
  });
  return { svg, background: transparent ? undefined : (frame.fill ?? undefined) };
}

export function exportFramePngResult(frame: Frame, options: PngExportOptions = {}): PngExportResult {
  const { svg, background } = framePngSource(frame, options);
  const canvas = exportCanvasBox(frame, options.nodeIds);
  const resolved = resolveExportSize(options.size ?? DEFAULT_EXPORT_SIZE, canvas.width, canvas.height);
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

/** The PNG scaled down to at most maxWidth wide (alpha kept); returned as is when already small. */
export function downscalePng(png: Buffer, width: number, height: number, maxWidth: number): Buffer {
  if (width <= maxWidth) return png;
  const outHeight = Math.max(1, Math.round((height * maxWidth) / width));
  const href = `data:image/png;base64,${png.toString("base64")}`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${maxWidth}" height="${outHeight}"><image href="${href}" width="${maxWidth}" height="${outHeight}" preserveAspectRatio="none"/></svg>`;
  return rasterizeSvg(svg, 1);
}
