import path from "node:path";
import { syncInstances } from "./components.js";
import { findFrame, listFrames } from "./document.js";
import { prepareFrameForExport } from "./export-prepare.js";
import { resolveExportSize } from "./export-size.js";
import { frameWarnings } from "./frame-warnings.js";
import { loadDocumentFile, resolveDocumentPath } from "./io.js";
import { exportFramePngResult } from "./png.js";
import {
  SHEET_GAP,
  SHEET_LABEL,
  SHEET_PAD,
  rasterizeSheet,
  sheetImageSvg,
  sheetLabelSvg,
  writeSheetPng,
} from "./review.js";
import { escapeXml } from "./xml.js";
import type { DesignWarning, Frame } from "./types.js";

export const DEFAULT_CONTACT_CELL = "160w";
export const CONTACT_MAX_COLUMNS = 6;
export const CONTACT_MAX_CELLS = 48;
export const CONTACT_MAX_CELL_PX = 1024;
export const CONTACT_MAX_SIDE_PX = 8192;
export const CONTACT_MAX_PIXELS = 4096 * 4096;
/** Cell size for frames that failed to render. */
const FALLBACK_CELL = { width: 160, height: 90 };

export class ContactSheetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ContactSheetError";
  }
}

export interface ContactSheetOptions {
  /** More documents after the first one. */
  paths?: string[];
  /** Frames to include from each document, in this order. Default: every frame. */
  frameIds?: string[];
  /** Export size per cell (64w / 160w / 0.25x …). Default 160w. */
  cellSize?: string;
  /** Default: one row up to 6 frames, then 6 per row. */
  columns?: number;
  /** Add a grayscale copy of each row under it. Default false. */
  grayscale?: boolean;
  assetRoots?: string[];
  outPath?: string;
  overwrite?: boolean;
}

export interface ContactSheetItem {
  file: string;
  frameId: string;
  name: string;
  width: number;
  height: number;
  warnings: DesignWarning[];
  /** Set when this frame could not be rendered; the cell shows the message instead. */
  error?: string;
}

export interface ContactSheetResult {
  png: Buffer;
  width: number;
  height: number;
  items: ContactSheetItem[];
  outPath?: string;
}

interface Cell {
  item: ContactSheetItem;
  png?: Buffer;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function clip(label: string, width: number): string {
  const max = Math.max(4, Math.floor(width / 7));
  return label.length > max ? `${label.slice(0, max - 1)}…` : label;
}

interface Planned {
  file: string;
  frameId: string;
  name: string;
  source?: Frame;
  /** Cell size, resolved before rendering so the sheet caps apply first. */
  width: number;
  height: number;
}

/** Load every document and list the frames to show, before rendering anything. */
async function planCells(files: string[], options: ContactSheetOptions): Promise<Planned[]> {
  const { frameIds } = options;
  const multi = files.length > 1;
  const planned: Planned[] = [];
  for (const filePath of files) {
    const file = resolveDocumentPath(filePath);
    const doc = syncInstances(await loadDocumentFile(file));
    const label = (name: string) => (multi ? `${path.basename(file)} / ${name}` : name);
    const sources = frameIds?.length
      ? frameIds.map((id) => ({ id, source: findFrame(doc, id) }))
      : listFrames(doc).map(({ frame }) => ({ id: frame.id, source: frame }));
    for (const { id, source } of sources) {
      const size = source
        ? resolveExportSize(options.cellSize ?? DEFAULT_CONTACT_CELL, source.width, source.height)
        : FALLBACK_CELL;
      if (size.width > CONTACT_MAX_CELL_PX || size.height > CONTACT_MAX_CELL_PX) {
        throw new ContactSheetError(`Cell ${size.width} x ${size.height} exceeds ${CONTACT_MAX_CELL_PX}px; use a smaller cellSize.`);
      }
      planned.push({ file, frameId: id, name: label(source?.name ?? id), source, width: size.width, height: size.height });
    }
    if (planned.length > CONTACT_MAX_CELLS) {
      throw new ContactSheetError(`Contact sheet is limited to ${CONTACT_MAX_CELLS} frames; pass frameIds or fewer files.`);
    }
  }
  return planned;
}

async function renderCell(planned: Planned, cellSize: string, assetRoots: string[] = []): Promise<Cell> {
  const { source, ...base } = planned;
  if (!source) return { item: { ...base, warnings: [], error: `Frame not found: ${base.frameId}` } };
  try {
    const { frame, fontFiles } = await prepareFrameForExport(source, base.file, assetRoots);
    const result = exportFramePngResult(frame, { size: cellSize, fontFiles });
    return { item: { ...base, warnings: frameWarnings(frame, fontFiles) }, png: result.png };
  } catch (error) {
    return { item: { ...base, warnings: [], error: message(error) } };
  }
}

function errorCellSvg(error: string, x: number, y: number, width: number, height: number): string {
  return [
    `<rect x="${x + 0.5}" y="${y + 0.5}" width="${width - 1}" height="${height - 1}" fill="#3a2323" stroke="#c05050" stroke-dasharray="4 3"/>`,
    `<text x="${x + 6}" y="${y + 18}" font-family="sans-serif" font-size="11" fill="#f0b0b0">${escapeXml(clip(error, width - 12))}</text>`,
  ].join("");
}

/**
 * One PNG with many frames as small tiles in a grid (label under each), on the export_review
 * backdrop, plus each frame's warnings. A frame that fails to render keeps its slot with an
 * `error`; a missing document or a sheet over the size caps throws.
 */
export async function contactSheetOp(filePath: string, options: ContactSheetOptions = {}): Promise<ContactSheetResult> {
  if (options.columns !== undefined && (!Number.isInteger(options.columns) || options.columns < 1)) {
    throw new ContactSheetError("columns must be a positive integer.");
  }
  const files = [filePath, ...(options.paths ?? [])];
  if (files.length > CONTACT_MAX_CELLS) {
    throw new ContactSheetError(`Contact sheet is limited to ${CONTACT_MAX_CELLS} frames; pass fewer files.`);
  }
  const planned = await planCells(files, options);
  if (planned.length === 0) throw new ContactSheetError("No frames to show.");
  const columns = Math.min(options.columns ?? CONTACT_MAX_COLUMNS, planned.length);
  const gridRows = Math.ceil(planned.length / columns);
  const rows = options.grayscale ? gridRows * 2 : gridRows;
  const cellW = Math.max(...planned.map((cell) => cell.width));
  const cellH = Math.max(...planned.map((cell) => cell.height));
  const slotH = cellH + SHEET_LABEL;
  const width = SHEET_PAD * 2 + columns * cellW + (columns - 1) * SHEET_GAP;
  const height = SHEET_PAD * 2 + rows * slotH + (rows - 1) * SHEET_GAP;
  if (width > CONTACT_MAX_SIDE_PX || height > CONTACT_MAX_SIDE_PX || width * height > CONTACT_MAX_PIXELS) {
    throw new ContactSheetError(
      `Contact sheet ${width} x ${height} is too large; use a smaller cellSize, fewer frames, or more columns.`,
    );
  }
  const cellSize = options.cellSize ?? DEFAULT_CONTACT_CELL;
  const cells: Cell[] = [];
  for (const entry of planned) cells.push(await renderCell(entry, cellSize, options.assetRoots));
  const parts: string[] = [];
  cells.forEach((cell, index) => {
    const column = index % columns;
    const gridRow = Math.floor(index / columns);
    const x = SHEET_PAD + column * (cellW + SHEET_GAP);
    const copies = options.grayscale ? [false, true] : [false];
    copies.forEach((gray, copy) => {
      const row = options.grayscale ? gridRow * 2 + copy : gridRow;
      const top = SHEET_PAD + row * (slotH + SHEET_GAP);
      const { item } = cell;
      const ix = x + Math.floor((cellW - item.width) / 2);
      const iy = top + cellH - item.height;
      const label = clip(gray ? `${item.name} · gray` : item.name, cellW);
      parts.push(
        cell.png
          ? sheetImageSvg({ png: cell.png, width: item.width, height: item.height, gray }, ix, iy)
          : errorCellSvg(item.error ?? "", ix, iy, item.width, item.height),
        sheetLabelSvg(label, x, top + cellH + 16),
      );
    });
  });
  const png = rasterizeSheet(parts, width, height);
  const outPath = options.outPath ? await writeSheetPng(options.outPath, png, options.overwrite) : undefined;
  return { png, width, height, items: cells.map((cell) => cell.item), outPath };
}
