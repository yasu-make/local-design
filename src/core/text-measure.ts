import { statSync } from "node:fs";
import { readdir } from "node:fs/promises";
import path from "node:path";
import { Resvg } from "@resvg/resvg-js";
import { hashBytes } from "./export-hash.js";
import { BUNDLED_FONT_FILES, resvgFontOptions } from "./fonts.js";
import { exportAssetRoots, isAllowedAssetPath } from "./images.js";
import { pathDBounds } from "./path-shape.js";
import { resolveRealPath } from "./paths.js";
import {
  alignLineXs,
  lineBaseline,
  textBodyXml,
  textFontAttrs,
  textLines,
  textMetricsKey,
  unionBox4,
} from "./text-layout.js";
import { escapeXml } from "./xml.js";
import type { DesignDocument, DesignNode, Frame, TextMetrics, TextNode } from "./types.js";

/**
 * Measures text with the same engine that rasterizes it. resvg converts <text> to glyph
 * paths, and Resvg#toString() prints those paths, so one Resvg instance measures every
 * line of every text node at once. Building it can scan system fonts (~150ms), so results
 * are keyed by layout key + a hash of the fonts, kept in memory and in the saved `metrics.key`.
 */

type Box4 = [number, number, number, number];

const FONT_EXT = /\.(ttf|otf|ttc|otc)$/i;
const CACHE_LIMIT = 1000;
const cache = new Map<string, TextMetrics>();

async function fontsIn(dir: string): Promise<string[]> {
  try {
    const entries = await readdir(dir, { withFileTypes: true });
    return entries
      .filter((entry) => entry.isFile() && FONT_EXT.test(entry.name))
      .map((entry) => path.join(dir, entry.name));
  } catch {
    return [];
  }
}

/**
 * .ttf/.otf files next to the document (and in its `fonts/` folder) plus asset roots.
 * These load into resvg on top of system fonts, so a document can ship its own fonts.
 */
export async function documentFontFiles(documentPath?: string, extraRoots: string[] = []): Promise<string[]> {
  const roots = exportAssetRoots(documentPath, extraRoots);
  const dirs = new Set<string>();
  for (const root of roots) {
    dirs.add(root);
    dirs.add(path.join(root, "fonts"));
  }
  // A symlinked `fonts/` folder must not pull files from outside the asset roots.
  const files = (await Promise.all([...dirs].map(fontsIn)))
    .flat()
    .map((file) => resolveRealPath(file))
    .filter((file) => isAllowedAssetPath(file, roots));
  return [...new Set(files)].sort();
}

/**
 * Hash of the fonts a measurement used: platform (system fonts differ per OS), then path, size and
 * mtime of the bundled and document fonts. A file measured elsewhere is measured again once.
 */
function fontsHash(fontFiles: string[]): string {
  const files = [...BUNDLED_FONT_FILES, ...fontFiles].map((file) => {
    try {
      const stat = statSync(file);
      return [file, stat.size, stat.mtimeMs];
    } catch {
      return [file];
    }
  });
  return hashBytes(JSON.stringify([process.platform, files])).slice(0, 16);
}

function measuredKey(node: TextNode, hash: string): string {
  return `${textMetricsKey(node)} ${hash}`;
}

function remember(key: string, metrics: TextMetrics): void {
  if (cache.size >= CACHE_LIMIT) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, metrics);
}

interface Probe {
  node: TextNode;
  ids: string[];
}

function probeMarkup(node: TextNode, index: number): { defs: string; body: string; ids: string[] } {
  const font = textFontAttrs(node);
  if (node.textPath) {
    const pathId = `mp${index}`;
    const id = `m${index}_p`;
    return {
      defs: `<path id="${pathId}" d="${escapeXml(node.textPath.d)}"/>`,
      body: `<g id="${id}"><text${font}>${textBodyXml(node, [0], pathId)}</text></g>`,
      ids: [id],
    };
  }
  const ids: string[] = [];
  // Measure each line alone at x=0 so alignment offsets can be derived from its ink span.
  const body = textLines(node.content)
    .map((line, lineIndex) => {
      const id = `m${index}_${lineIndex}`;
      ids.push(id);
      return `<g id="${id}"><text${font}><tspan x="0" y="${lineBaseline(node, lineIndex)}">${escapeXml(line)}</tspan></text></g>`;
    })
    .join("");
  return { defs: "", body, ids };
}

function segmentBoxes(usvg: string): Map<string, Box4 | null> {
  const out = new Map<string, Box4 | null>();
  const marks = [...usvg.matchAll(/<g id="(m\d+_(?:\d+|p))"(\/?)>/g)];
  marks.forEach((mark, index) => {
    const id = mark[1];
    if (mark[2] === "/") {
      out.set(id, null);
      return;
    }
    const start = (mark.index ?? 0) + mark[0].length;
    const end = index + 1 < marks.length ? (marks[index + 1].index ?? usvg.length) : usvg.length;
    const segment = usvg.slice(start, end);
    let box: Box4 | null = null;
    for (const match of segment.matchAll(/\sd="([^"]+)"/g)) {
      const bounds = pathDBounds(match[1]);
      if (!bounds) continue;
      const next: Box4 = [bounds.x, bounds.y, bounds.x + bounds.width, bounds.y + bounds.height];
      box = box ? unionBox4(box, next) : next;
    }
    out.set(id, box);
  });
  return out;
}

function metricsFromProbe(probe: Probe, boxes: Map<string, Box4 | null>, fontSize: number, key: string): TextMetrics {
  const node = probe.node;
  if (node.textPath) {
    const box = boxes.get(probe.ids[0]) ?? null;
    return { key, box: box ?? [0, 0, 1, fontSize], lineX: [0] };
  }
  const lineBoxes = probe.ids.map((id) => boxes.get(id) ?? null);
  const lineX = alignLineXs(
    lineBoxes.map((box) => (box ? [box[0], box[2]] : null)),
    node.textAlign ?? "left",
  );
  let box: Box4 | null = null;
  lineBoxes.forEach((line, index) => {
    if (!line) return;
    const shifted: Box4 = [line[0] + lineX[index], line[1], line[2] + lineX[index], line[3]];
    box = box ? unionBox4(box, shifted) : shifted;
  });
  return { key, box: box ?? [0, 0, 1, fontSize], lineX: lineX.map((value) => Math.round(value * 1000) / 1000) };
}

/**
 * Measure text nodes in place: sets `metrics` and sizes width/height to the ink box. Nodes whose
 * stored metrics already carry this key are not measured again. Returns the nodes that were measured.
 */
function measureTextNodes(nodes: TextNode[], fontFiles: string[] = []): TextNode[] {
  const hash = fontsHash(fontFiles);
  const pending: TextNode[] = [];
  const measured: TextNode[] = [];
  for (const node of nodes) {
    const key = measuredKey(node, hash);
    if (node.metrics?.key === key) {
      applyMetrics(node, node.metrics);
      continue;
    }
    measured.push(node);
    const hit = cache.get(key);
    if (hit) applyMetrics(node, hit);
    else pending.push(node);
  }
  if (pending.length === 0) return measured;
  const defs: string[] = [];
  const bodies: string[] = [];
  const probes: Probe[] = pending.map((node, index) => {
    const markup = probeMarkup(node, index);
    if (markup.defs) defs.push(markup.defs);
    bodies.push(markup.body);
    return { node, ids: markup.ids };
  });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"><defs>${defs.join("")}</defs>${bodies.join("")}</svg>`;
  const usvg = new Resvg(svg, {
    font: resvgFontOptions(svg, fontFiles),
  }).toString();
  const boxes = segmentBoxes(usvg);
  for (const probe of probes) {
    const metrics = metricsFromProbe(probe, boxes, probe.node.fontSize, measuredKey(probe.node, hash));
    remember(metrics.key, metrics);
    applyMetrics(probe.node, metrics);
  }
  return measured;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function applyMetrics(node: TextNode, metrics: TextMetrics): void {
  node.metrics = { key: metrics.key, box: [...metrics.box], lineX: [...metrics.lineX] };
  node.width = round2(Math.max(1, metrics.box[2]));
  node.height = round2(Math.max(1, metrics.box[3]));
}

function collectTextNodes(nodes: DesignNode[], out: TextNode[] = []): TextNode[] {
  for (const node of nodes) {
    if (node.type === "text") out.push(node);
    else if (node.type === "group") collectTextNodes(node.children, out);
  }
  return out;
}

/** Measure every text node of a frame in place. */
export function measureFrameTexts(frame: Frame, fontFiles: string[] = []): void {
  measureTextNodes(collectTextNodes(frame.children), fontFiles);
}

/**
 * Re-measure text whose metrics are missing or stale, in place. Returns the nodes that changed.
 * Used before saving so the file carries sizes that match what export draws.
 */
export function refreshDocumentTextMetrics(doc: DesignDocument, fontFiles: string[] = []): TextNode[] {
  const nodes = doc.pages.flatMap((page) => page.frames.flatMap((frame) => collectTextNodes(frame.children)));
  return measureTextNodes(nodes, fontFiles);
}
