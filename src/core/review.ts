import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { syncInstances } from "./components.js";
import { requireFrame } from "./document.js";
import { prepareFrameForExport } from "./export-prepare.js";
import { assertWritableFiles } from "./export-write.js";
import { loadDocumentFile, resolveDocumentPath } from "./io.js";
import { exportFramePngResult, rasterizeSvg } from "./png.js";
import { frameWarnings } from "./frame-warnings.js";
import { escapeXml } from "./xml.js";
import type { DesignWarning } from "./types.js";

/** Typical small displays: game list tiles and video sidebars sit around 160–320px wide. */
export const DEFAULT_REVIEW_SIZES = ["640w", "320w", "160w"];

export interface ReviewOptions {
  frameId?: string;
  sizes?: string[];
  /** Add a grayscale copy at the middle size to check value contrast. Default true. */
  grayscale?: boolean;
  assetRoots?: string[];
  outPath?: string;
  overwrite?: boolean;
}

export interface ReviewResult {
  png: Buffer;
  width: number;
  height: number;
  frameId: string;
  items: Array<{ label: string; width: number; height: number }>;
  warnings: DesignWarning[];
  outPath?: string;
}

export const SHEET_PAD = 24;
export const SHEET_GAP = 24;
export const SHEET_LABEL = 22;
const PAD = SHEET_PAD;
const GAP = SHEET_GAP;
const LABEL = SHEET_LABEL;

export interface SheetTile {
  png: Buffer;
  width: number;
  height: number;
  gray: boolean;
}

export function sheetLabelSvg(text: string, x: number, y: number): string {
  return `<text x="${x}" y="${y}" font-family="sans-serif" font-size="13" fill="#d8d8d8">${escapeXml(text)}</text>`;
}

/** Image with a thin border; gray tiles use the backdrop's saturate filter. */
export function sheetImageSvg(tile: SheetTile, x: number, y: number): string {
  const href = `data:image/png;base64,${tile.png.toString("base64")}`;
  const filter = tile.gray ? ` filter="url(#gray)"` : "";
  return (
    `<image href="${href}" x="${x}" y="${y}" width="${tile.width}" height="${tile.height}"${filter}/>` +
    `<rect x="${x - 0.5}" y="${y - 0.5}" width="${tile.width + 1}" height="${tile.height + 1}" fill="none" stroke="#555555"/>`
  );
}

/** Rasterize tiles on the neutral dark backdrop shared by review and contact sheets. */
export function rasterizeSheet(parts: string[], width: number, height: number): Buffer {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><defs><filter id="gray" color-interpolation-filters="sRGB"><feColorMatrix type="saturate" values="0"/></filter></defs><rect width="${width}" height="${height}" fill="#2b2b2b"/>${parts.join("")}</svg>`;
  return rasterizeSvg(svg, 1);
}

/** Write a sheet PNG. Overwrites unless overwrite is false. Returns the resolved path. */
export async function writeSheetPng(outPath: string, png: Buffer, overwrite?: boolean): Promise<string> {
  const resolved = resolveDocumentPath(outPath);
  await assertWritableFiles([resolved], overwrite !== false);
  await mkdir(path.dirname(resolved), { recursive: true });
  await writeFile(resolved, png);
  return resolved;
}

/**
 * One PNG with the frame rendered at several small sizes side by side (plus a grayscale copy),
 * on a neutral dark backdrop, so the agent can judge readability at thumbnail scale in one look.
 */
export async function exportReviewOp(filePath: string, options: ReviewOptions = {}): Promise<ReviewResult> {
  const resolved = resolveDocumentPath(filePath);
  const doc = syncInstances(await loadDocumentFile(resolved));
  const source = requireFrame(doc, options.frameId);
  const { frame, fontFiles } = await prepareFrameForExport(source, resolved, options.assetRoots);
  const sizes = options.sizes?.length ? options.sizes : DEFAULT_REVIEW_SIZES;
  const renders: Array<SheetTile & { label: string; spec: string }> = sizes.map((size) => {
    const result = exportFramePngResult(frame, { size, fontFiles });
    const { width, height, spec } = result.size;
    return { label: `${spec} · ${width}×${height}`, png: result.png, width, height, spec, gray: false };
  });
  if (options.grayscale !== false && renders.length > 0) {
    const middle = renders[Math.floor(renders.length / 2)];
    renders.push({ ...middle, label: `${middle.spec} gray`, gray: true });
  }
  const tallest = Math.max(...renders.map((item) => item.height));
  let x = PAD;
  const parts: string[] = [];
  for (const item of renders) {
    parts.push(sheetLabelSvg(item.label, x, PAD + 14), sheetImageSvg(item, x, PAD + LABEL + (tallest - item.height)));
    x += item.width + GAP;
  }
  const width = Math.max(1, Math.round(x - GAP + PAD));
  const height = Math.round(PAD * 2 + LABEL + tallest);
  const png = rasterizeSheet(parts, width, height);
  const outPath = options.outPath ? await writeSheetPng(options.outPath, png, options.overwrite) : undefined;
  return {
    png,
    width,
    height,
    frameId: source.id,
    items: renders.map((item) => ({ label: item.label, width: item.width, height: item.height })),
    warnings: frameWarnings(frame, fontFiles),
    outPath,
  };
}
