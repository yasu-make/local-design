import { statSync } from "node:fs";
import { readdir } from "node:fs/promises";
import path from "node:path";
import { Resvg } from "@resvg/resvg-js";
import { hashBytes } from "./export-hash.js";
import { BUNDLED_FONT_FILES, resvgFontOptions } from "./fonts.js";
import { exportAssetRoots, isAllowedAssetPath } from "./images.js";
import { pathDBounds } from "./path-shape.js";
import { resolveRealPath } from "./paths.js";
import type { FontFaceInfo } from "./font-catalog.js";
import { bundledFontDrawsNode, exportFaces, planTextFonts, type TextFontPlan } from "./text-fonts.js";
import {
  alignLineXs,
  collectTextNodes,
  lineBaseline,
  round3,
  textBodyXml,
  textBoxSize,
  textFontAttrs,
  textLines,
  textMetricsKey,
  unionBox4,
  wrapsText,
  wrapText,
} from "./text-layout.js";
import { attr, escapeXml } from "./xml.js";
import type { DesignDocument, Frame, TextMetrics, TextNode, TextRun } from "./types.js";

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
/** Advance and ink right edge of words and characters that fixed-width text wraps with, by fonts hash + run. */
type Advance = { advance: number; right: number };
const advanceCache = new Map<string, Advance>();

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

function measuredKey(node: TextNode, hash: string, plan: TextFontPlan | null): string {
  const faces = plan?.signature ? ` ${hashBytes(plan.signature).slice(0, 8)}` : "";
  return `${textMetricsKey(node)} ${hash}${faces}`;
}

function remember<T>(store: Map<string, T>, key: string, value: T, limit = CACHE_LIMIT): void {
  if (store.size >= limit) {
    const oldest = store.keys().next().value;
    if (oldest !== undefined) store.delete(oldest);
  }
  store.set(key, value);
}

/** One run of a line, measured alone at x=0. */
interface RunProbe {
  id: string;
  text: string;
  fontFamily: string;
}

interface Probe {
  node: TextNode;
  key: string;
  /** Text on a path: the id of its one group. */
  pathGroup?: string;
  /** Per line, per run (one run per line unless the plan splits lines). */
  lines: RunProbe[][];
  /** Store the runs in metrics (the plan split the text or replaced its font). */
  split: boolean;
  /** Wrapped lines (fixed width), stored in metrics. */
  wrapped?: string[];
}

/** Whitespace has no ink, so its advance is that of "|" + it minus that of "|". */
const BAR = "|";

function isWhitespaceRun(text: string): boolean {
  return text !== "" && !/\S/u.test(text);
}

/**
 * Group `${id}s` holds the run's ink at x=0. On lines with several runs, `${id}e` holds it
 * end-anchored, so the two give the run's advance (`b` groups: the "|" used for whitespace).
 */
function runMarkup(node: TextNode, line: number, run: RunProbe, withAdvance: boolean): string {
  const font = textFontAttrs(node);
  const family = run.fontFamily === node.fontFamily ? "" : attr("font-family", run.fontFamily);
  const group = (id: string, body: string, anchor = "") =>
    `<g id="${id}"><text${font}${anchor}><tspan x="0" y="${lineBaseline(node, line)}"${family}>${escapeXml(body)}</tspan></text></g>`;
  if (!withAdvance) return group(`${run.id}s`, run.text);
  const body = isWhitespaceRun(run.text) ? `${BAR}${run.text}` : run.text;
  const pair = (id: string, text: string) => group(`${id}s`, text) + group(`${id}e`, text, ' text-anchor="end"');
  return pair(run.id, body) + (body === run.text ? "" : pair(`${run.id}b`, BAR));
}

function probeMarkup(
  node: TextNode,
  index: number,
  key: string,
  plan: TextFontPlan | null,
  wrapped?: string[],
): { defs: string; body: string; probe: Probe } {
  if (node.textPath) {
    const pathId = `mp${index}`;
    const pathGroup = `m${index}_p`;
    return {
      defs: `<path id="${pathId}" d="${escapeXml(node.textPath.d)}"/>`,
      body: `<g id="${pathGroup}"><text${textFontAttrs(node)}>${textBodyXml(node, { lineX: [0] }, pathId)}</text></g>`,
      probe: { node, key, pathGroup, lines: [], split: false },
    };
  }
  const runs = plan?.lines ?? (wrapped ?? textLines(node.content)).map((text) => [{ text, fontFamily: node.fontFamily }]);
  const bodies: string[] = [];
  const lines = runs.map((line, lineIndex) =>
    line.map((run, runIndex): RunProbe => {
      const probe = { id: `m${index}_${lineIndex}_${runIndex}`, ...run };
      bodies.push(runMarkup(node, lineIndex, probe, line.length > 1));
      return probe;
    }),
  );
  return { defs: "", body: bodies.join(""), probe: { node, key, lines, split: Boolean(plan?.lines), wrapped } };
}

function segmentBoxes(usvg: string): Map<string, Box4 | null> {
  const out = new Map<string, Box4 | null>();
  const marks = [...usvg.matchAll(/<g id="(m\d+_[0-9a-z_]+)"(\/?)>/g)];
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

/** Pen advance of a run: start- minus end-anchored ink, plus the letter spacing resvg leaves off the end. */
function runAdvance(boxes: Map<string, Box4 | null>, run: RunProbe, spacing: number): number {
  const span = (id: string) => {
    const start = boxes.get(`${id}s`);
    const end = boxes.get(`${id}e`);
    return start && end ? start[0] - end[0] + spacing : 0;
  };
  return isWhitespaceRun(run.text) ? span(run.id) - span(`${run.id}b`) : span(run.id);
}

function metricsFromProbe(probe: Probe, boxes: Map<string, Box4 | null>): TextMetrics {
  const { node, key } = probe;
  const fontSize = node.fontSize;
  if (probe.pathGroup) {
    const box = boxes.get(probe.pathGroup) ?? null;
    return { key, box: box ?? [0, 0, 1, fontSize], lineX: [0] };
  }
  const spacing = node.letterSpacing ?? 0;
  const runs: TextRun[][] = [];
  const lineBoxes = probe.lines.map((line) => {
    let x = 0;
    let box: Box4 | null = null;
    const placed: TextRun[] = [];
    for (const run of line) {
      placed.push({ text: run.text, x: round3(x), fontFamily: run.fontFamily });
      const ink = isWhitespaceRun(run.text) ? null : (boxes.get(`${run.id}s`) ?? null);
      if (ink) {
        const shifted: Box4 = [ink[0] + x, ink[1], ink[2] + x, ink[3]];
        box = box ? unionBox4(box, shifted) : shifted;
      }
      if (line.length > 1) x += runAdvance(boxes, run, spacing);
    }
    runs.push(placed);
    return box;
  });
  const lineX = alignLineXs(
    lineBoxes.map((box) => (box ? [box[0], box[2]] : null)),
    node.textAlign ?? "left",
    probe.wrapped ? node.width : undefined,
  );
  let box: Box4 | null = null;
  lineBoxes.forEach((line, index) => {
    if (!line) return;
    const shifted: Box4 = [line[0] + lineX[index], line[1], line[2] + lineX[index], line[3]];
    box = box ? unionBox4(box, shifted) : shifted;
  });
  const metrics: TextMetrics = { key, box: box ?? [0, 0, 1, fontSize], lineX: lineX.map(round3) };
  if (probe.split) metrics.runs = runs;
  if (probe.wrapped) metrics.lines = probe.wrapped;
  return metrics;
}

interface AdvanceProbe {
  node: TextNode;
  text: string;
  fontFamily: string;
}

/** Advances of `probes` (by cache id) in one resvg pass, into `out` and the cache. */
function measureAdvances(probes: Map<string, AdvanceProbe>, fontFiles: string[], out: Map<string, Advance>): void {
  const entries = [...probes];
  const runs = entries.map(([, probe], index): RunProbe => ({ id: `m${index}_a`, text: probe.text, fontFamily: probe.fontFamily }));
  const body = entries.map(([, probe], index) => runMarkup(probe.node, 0, runs[index], true)).join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1">${body}</svg>`;
  const boxes = segmentBoxes(new Resvg(svg, { font: resvgFontOptions(svg, fontFiles) }).toString());
  entries.forEach(([id, probe], index) => {
    const run = runs[index];
    const advance = runAdvance(boxes, run, probe.node.letterSpacing ?? 0);
    const size = { advance, right: boxes.get(`${run.id}s`)?.[2] ?? 0 };
    out.set(id, size);
    remember(advanceCache, id, size, CACHE_LIMIT * 20);
  });
}

/**
 * Wrapped lines of fixed-width nodes, from resvg advances of each piece in the font the plan draws it with.
 * A first wrap with unknown pieces counted as too wide asks for every word, space and character; one resvg pass
 * measures them, then the wrap runs again. Kerning between pieces is left out; the drawn lines are measured as a whole.
 */
function wrapNodes(
  items: Array<{ node: TextNode; plan: TextFontPlan | null }>,
  fontFiles: string[],
  hash: string,
  faces: () => FontFaceInfo[],
): string[][] {
  const runsOf = new Map<string, Array<{ text: string; fontFamily: string }>>();
  const missing = new Map<string, AdvanceProbe>();
  const measured = new Map<string, Advance>();
  const wrapAll = () =>
    items.map(({ node, plan }, index) => {
      const font = textFontAttrs(node);
      const measure = (text: string) => {
        const memo = `${index} ${text}`;
        let runs = runsOf.get(memo);
        if (!runs) {
          runs = (plan && planTextFonts(node, faces(), [text]).lines?.[0]) || [{ text, fontFamily: node.fontFamily }];
          runsOf.set(memo, runs);
        }
        let advance = 0;
        let right = 0;
        for (const run of runs) {
          const id = `${hash} ${JSON.stringify([font, run.fontFamily, run.text])}`;
          const size = measured.get(id) ?? advanceCache.get(id);
          if (!size) missing.set(id, { node, ...run });
          else if (size.right > 0) right = advance + size.right;
          advance += size?.advance ?? 0;
        }
        return { advance, right: missing.size ? Infinity : right };
      };
      return wrapText(node.content, node.width, measure);
    });
  const wrapped = wrapAll();
  if (missing.size === 0) return wrapped;
  measureAdvances(missing, fontFiles, measured);
  missing.clear();
  return wrapAll();
}

/**
 * Measure text nodes in place: sets `metrics` and sizes width/height to the ink box. Nodes whose
 * stored metrics already carry this key are not measured again. Returns the nodes that were measured.
 * Fonts are planned first (text-fonts.ts); system fonts are read only for text Inter cannot draw.
 */
function measureTextNodes(nodes: TextNode[], fontFiles: string[] = []): TextNode[] {
  const hash = fontsHash(fontFiles);
  let faces: FontFaceInfo[] | undefined;
  const pending: Array<{ node: TextNode; key: string; plan: TextFontPlan | null }> = [];
  const measured: TextNode[] = [];
  for (const node of nodes) {
    const plan = bundledFontDrawsNode(node) ? null : planTextFonts(node, (faces ??= exportFaces(fontFiles)));
    const key = measuredKey(node, hash, plan);
    if (node.metrics?.key === key) {
      applyMetrics(node, node.metrics);
      continue;
    }
    measured.push(node);
    const hit = cache.get(key);
    if (hit) applyMetrics(node, hit);
    else pending.push({ node, key, plan });
  }
  if (pending.length === 0) return measured;
  const wrapping = pending.filter((item) => wrapsText(item.node));
  const wrappedLines = new Map<TextNode, string[]>();
  if (wrapping.length) {
    const allFaces = () => (faces ??= exportFaces(fontFiles));
    wrapNodes(wrapping, fontFiles, hash, allFaces).forEach((lines, index) => {
      const item = wrapping[index];
      wrappedLines.set(item.node, lines);
      // Fonts per wrapped line: the drawn runs follow the wrap points.
      if (item.plan) item.plan = planTextFonts(item.node, allFaces(), lines);
    });
  }
  const defs: string[] = [];
  const bodies: string[] = [];
  const probes: Probe[] = pending.map(({ node, key, plan }, index) => {
    const markup = probeMarkup(node, index, key, plan, wrappedLines.get(node));
    if (markup.defs) defs.push(markup.defs);
    bodies.push(markup.body);
    return markup.probe;
  });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"><defs>${defs.join("")}</defs>${bodies.join("")}</svg>`;
  const usvg = new Resvg(svg, {
    font: resvgFontOptions(svg, fontFiles),
  }).toString();
  const boxes = segmentBoxes(usvg);
  for (const probe of probes) {
    const metrics = metricsFromProbe(probe, boxes);
    remember(cache, metrics.key, metrics);
    applyMetrics(probe.node, metrics);
  }
  return measured;
}

function applyMetrics(node: TextNode, metrics: TextMetrics): void {
  node.metrics = { key: metrics.key, box: [...metrics.box], lineX: [...metrics.lineX] };
  if (metrics.runs) node.metrics.runs = metrics.runs.map((line) => line.map((run) => ({ ...run })));
  if (metrics.lines) node.metrics.lines = [...metrics.lines];
  Object.assign(node, textBoxSize(node, node.metrics));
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
