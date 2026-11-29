import { FILE_EXTENSION } from "../constants.js";
import { parseHexColor, toHexRgb } from "./color.js";
import { syncDocument } from "./components.js";
import { listFrames } from "./document.js";
import { loadDocumentFile, resolveDocumentPath } from "./io.js";
import { hasPaint } from "./paint.js";
import { HEX_COLOR } from "./schema.js";
import { documentFontFiles, measureFrameTexts } from "./text-measure.js";
import type { DesignNode, Frame, Paint } from "./types.js";
import { frameContentBounds } from "./warnings.js";

/**
 * Set consistency check: every frame of every document is one item of an icon set. Flags colors
 * off the shared palette, outline widths far from the set median, and silhouettes much larger or
 * smaller than the rest. Reads documents only; writes nothing.
 */

export const SET_CHECK_MAX_FILES = 200;
const MAX_PALETTE = 256;
const TOP_COLORS = 24;
/** Outline widths are compared as if every frame were 512 px on its longest side. */
const NORMALIZED_SIDE = 512;

export interface SetCheckOptions {
  files: string[];
  /** Extra palette colors, added to the color tokens of the documents. */
  palette?: string[];
  /** Max RGB distance (0–441) from the nearest palette color. Default 12. */
  colorTolerance?: number;
  /** Outline outlier when farther from the median than max(outlineMinPx, outlineTolerance × median). Default 0.25. */
  outlineTolerance?: number;
  /** Default 2 (normalized px). */
  outlineMinPx?: number;
  /** Silhouette outlier when |fraction − median| / median exceeds this. Default 0.15. */
  silhouetteTolerance?: number;
  /** Extra font directories for measuring text, as for export. */
  assetRoots?: string[];
}

interface ItemRef {
  path: string;
  frameId: string;
  frameName: string;
}

export type SetOutlier =
  | (ItemRef & { kind: "off_palette"; nodeId: string; property: string; color: string; nearest: string; distance: number })
  | (ItemRef & {
      kind: "outline_width";
      nodeId: string;
      source: "outline" | "stroke";
      width: number;
      normalized: number;
      median: number;
    })
  | (ItemRef & { kind: "silhouette_size"; fraction: number; median: number });

export interface SetCheckResult {
  summary: { files: number; frames: number; outliers: number; paletteSize: number; notes: string[] };
  outliers: SetOutlier[];
  stats: {
    outlineMedian?: number;
    silhouetteMedian?: number;
    /** Only when the palette is empty: most used colors, to help pick one. */
    colors?: Array<{ color: string; count: number; frames: number }>;
  };
}

interface Item extends ItemRef {
  frame: Frame;
}

function assertHex(color: string, where: string): string {
  if (typeof color !== "string" || !HEX_COLOR.test(color)) throw new Error(`${where}: "${String(color).slice(0, 40)}" is not a hex color`);
  return color;
}

async function loadItems(files: string[], assetRoots: string[]): Promise<{ items: Item[]; tokens: string[]; paths: string[] }> {
  if (files.length > SET_CHECK_MAX_FILES) throw new Error(`check_set takes at most ${SET_CHECK_MAX_FILES} files`);
  const paths = [...new Set(files.map((file) => resolveDocumentPath(file)))];
  const items: Item[] = [];
  const tokens: string[] = [];
  for (const resolved of paths) {
    if (!resolved.endsWith(FILE_EXTENSION)) throw new Error(`check_set reads ${FILE_EXTENSION} documents only: ${resolved}`);
    const doc = syncDocument(await loadDocumentFile(resolved));
    tokens.push(...Object.values(doc.style?.colors ?? {}));
    const fontFiles = await documentFontFiles(resolved, assetRoots);
    for (const { frame } of listFrames(doc)) {
      measureFrameTexts(frame, fontFiles);
      items.push({ path: resolved, frameId: frame.id, frameName: frame.name, frame });
    }
  }
  return { items, tokens, paths };
}

/** Visible, painted nodes: skips hidden subtrees and the mask child of clip/mask groups. */
function eachPainted(nodes: DesignNode[], visit: (node: DesignNode) => void): void {
  for (const node of nodes) {
    if (!node.visible) continue;
    visit(node);
    if (node.type === "group") eachPainted(node.clip || node.mask ? node.children.slice(1) : node.children, visit);
  }
}

function paintColors(paint: Paint, property: string): Array<{ property: string; color: string }> {
  if (!paint) return [];
  if (typeof paint === "string") return [{ property, color: paint }];
  if (paint.type === "linear" || paint.type === "radial") {
    return paint.stops.map((stop, index) => ({ property: `${property}.stops.${index}`, color: stop.color }));
  }
  const out = [{ property: `${property}.color`, color: paint.color }];
  if (paint.type === "pattern" && paint.background) out.push({ property: `${property}.background`, color: paint.background });
  return out;
}

function nodeColors(node: DesignNode): Array<{ property: string; color: string }> {
  const out = paintColors(node.fill, "fill");
  if (node.strokeWidth > 0) out.push(...paintColors(node.stroke, "stroke"));
  if (node.type === "group" && node.outline && node.outline.strokeWidth > 0) {
    out.push(...paintColors(node.outline.stroke, "outline.stroke"));
  }
  (node.effects ?? []).forEach((effect, index) => {
    if (effect.type !== "layerBlur") out.push({ property: `effects.${index}.color`, color: effect.color });
  });
  return out.filter((entry) => parseHexColor(entry.color).a > 0);
}

function distance(a: string, b: string): number {
  const x = parseHexColor(a);
  const y = parseHexColor(b);
  return Math.hypot(x.r - y.r, x.g - y.g, x.b - y.b);
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function maxSide(frame: Frame): number {
  return Math.max(frame.width, frame.height);
}

function ref(item: Item): ItemRef {
  return { path: item.path, frameId: item.frameId, frameName: item.frameName };
}

function checkColors(items: Item[], palette: string[], tolerance: number): SetOutlier[] {
  const outliers: SetOutlier[] = [];
  for (const item of items) {
    eachPainted(item.frame.children, (node) => {
      for (const { property, color } of nodeColors(node)) {
        let nearest = palette[0];
        let best = Infinity;
        for (const candidate of palette) {
          const d = distance(color, candidate);
          if (d < best) [best, nearest] = [d, candidate];
        }
        if (best > tolerance) {
          outliers.push({ kind: "off_palette", ...ref(item), nodeId: node.id, property, color, nearest, distance: best });
        }
      }
    });
  }
  return outliers;
}

function colorStats(items: Item[]): NonNullable<SetCheckResult["stats"]["colors"]> {
  const counts = new Map<string, { count: number; frames: Set<string> }>();
  for (const item of items) {
    eachPainted(item.frame.children, (node) => {
      for (const { color } of nodeColors(node)) {
        const key = toHexRgb(color);
        const entry = counts.get(key) ?? { count: 0, frames: new Set<string>() };
        entry.count += 1;
        entry.frames.add(`${item.path}\0${item.frameId}`);
        counts.set(key, entry);
      }
    });
  }
  return [...counts]
    .map(([color, entry]) => ({ color, count: entry.count, frames: entry.frames.size }))
    .sort((a, b) => b.frames - a.frames || b.count - a.count)
    .slice(0, TOP_COLORS);
}

/**
 * Group outlines (outline.strokeWidth) per frame. A frame with no group outline at all uses the
 * strokeWidth of its stroked nodes instead.
 */
function outlineWidths(item: Item) {
  const outlines: Array<{ nodeId: string; width: number; source: "outline" | "stroke" }> = [];
  const strokes: typeof outlines = [];
  eachPainted(item.frame.children, (node) => {
    if (node.type === "group") {
      if (node.outline && node.outline.strokeWidth > 0 && hasPaint(node.outline.stroke)) {
        outlines.push({ nodeId: node.id, width: node.outline.strokeWidth, source: "outline" });
      }
    } else if (node.strokeWidth > 0 && hasPaint(node.stroke)) {
      strokes.push({ nodeId: node.id, width: node.strokeWidth, source: "stroke" });
    }
  });
  const scale = NORMALIZED_SIDE / maxSide(item.frame);
  return (outlines.length ? outlines : strokes).map((entry) => ({ ...entry, normalized: entry.width * scale }));
}

function checkOutlines(items: Item[], tolerance: number, minPx: number): { outliers: SetOutlier[]; median?: number } {
  const widths = items.flatMap((item) => outlineWidths(item).map((entry) => ({ item, ...entry })));
  if (widths.length < 2) return { outliers: [] };
  const mid = median(widths.map((entry) => entry.normalized));
  const limit = Math.max(minPx, tolerance * mid);
  const outliers: SetOutlier[] = widths
    .filter((entry) => Math.abs(entry.normalized - mid) > limit)
    .map(({ item, ...entry }) => ({ kind: "outline_width", ...ref(item), ...entry, median: mid }));
  return { outliers, median: mid };
}

function checkSilhouettes(items: Item[], tolerance: number): { outliers: SetOutlier[]; median?: number } {
  const sized = items.flatMap((item) => {
    const box = frameContentBounds(item.frame);
    if (!box) return [];
    return [{ item, fraction: Math.max(box.maxX - box.minX, box.maxY - box.minY) / maxSide(item.frame) }];
  });
  if (sized.length < 2) return { outliers: [] };
  const mid = median(sized.map((entry) => entry.fraction));
  const outliers: SetOutlier[] = sized
    .filter((entry) => mid > 0 && Math.abs(entry.fraction - mid) / mid > tolerance)
    .map(({ item, fraction }) => ({ kind: "silhouette_size", ...ref(item), fraction, median: mid }));
  return { outliers, median: mid };
}

export async function checkSet(options: SetCheckOptions): Promise<SetCheckResult> {
  if (!options.files.length) throw new Error("check_set needs at least one document path");
  if ((options.palette?.length ?? 0) > MAX_PALETTE) throw new Error(`palette takes at most ${MAX_PALETTE} colors`);
  const extra = (options.palette ?? []).map((color, index) => assertHex(color, `palette.${index}`));
  const { items, tokens, paths } = await loadItems(options.files, options.assetRoots ?? []);
  const palette = [...new Set([...tokens, ...extra].map(toHexRgb))];
  const notes: string[] = [];
  const stats: SetCheckResult["stats"] = {};
  let outliers: SetOutlier[] = [];
  if (palette.length === 0) {
    notes.push("Palette is empty (no color tokens, no palette option): off_palette skipped. stats.colors lists the most used colors.");
    stats.colors = colorStats(items);
  }
  if (items.length < 2) {
    notes.push(`Need at least 2 frames to compare; found ${items.length}.`);
  } else {
    if (palette.length) outliers = checkColors(items, palette, options.colorTolerance ?? 12);
    const outlines = checkOutlines(items, options.outlineTolerance ?? 0.25, options.outlineMinPx ?? 2);
    const silhouettes = checkSilhouettes(items, options.silhouetteTolerance ?? 0.15);
    outliers = [...outliers, ...outlines.outliers, ...silhouettes.outliers];
    if (outlines.median === undefined) notes.push("Fewer than 2 outline or stroke widths: outline_width skipped.");
    else stats.outlineMedian = outlines.median;
    if (silhouettes.median === undefined) notes.push("Fewer than 2 frames with content: silhouette_size skipped.");
    else stats.silhouetteMedian = silhouettes.median;
  }
  return {
    summary: { files: paths.length, frames: items.length, outliers: outliers.length, paletteSize: palette.length, notes },
    outliers,
    stats,
  };
}
