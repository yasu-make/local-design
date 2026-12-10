import { pathDBounds } from "./path-shape.js";
import { attr, escapeXml } from "./xml.js";
import type { DesignNode, TextAlign, TextMetrics, TextNode } from "./types.js";

/**
 * Text layout shared by the renderer (browser + Node) and the resvg measurer (Node).
 * Line i has its baseline at fontSize + i * fontSize * lineHeight and starts at lineX[i].
 * lineX comes from measured ink boxes so textAlign lines up the drawn glyphs, not advance boxes.
 * Fixed-width text wraps with wrapText: resvg advances in Node (saved in metrics.lines), estimates before that.
 */

export const DEFAULT_LINE_HEIGHT = 1.2;

type Box4 = [number, number, number, number];

export function collectTextNodes(nodes: DesignNode[], out: TextNode[] = []): TextNode[] {
  for (const node of nodes) {
    if (node.type === "text") out.push(node);
    else if (node.type === "group") collectTextNodes(node.children, out);
  }
  return out;
}

export function textLines(content: string): string[] {
  return content.split(/\r?\n/);
}

/** Fixed width: `width` is the wrap width. Text on a path does not wrap. */
export function wrapsText(node: TextNode): boolean {
  return node.textAutoResize === "fixed-width" && !node.textPath;
}

export function textMetricsKey(node: TextNode): string {
  const key: unknown[] = [
    node.content,
    node.fontFamily,
    node.fontSize,
    node.fontWeight,
    node.letterSpacing ?? 0,
    node.lineHeight ?? DEFAULT_LINE_HEIGHT,
    node.textAlign ?? "left",
    node.textPath ?? null,
  ];
  // Appended only when wrapping, so auto-width keys (and saved files) stay as they were.
  if (wrapsText(node)) key.push("fixed-width", node.width);
  return JSON.stringify(key);
}

/**
 * A piece of text: its pen advance (letter spacing after every character included) and the right edge of its
 * ink from the pen start. Lines fit by ink, so a fixed width equal to the auto width keeps the line whole.
 */
export type TextMeasure = (text: string) => { advance: number; right: number };

/** Characters that may not start a line (closing marks): no wrap point before them. */
const NO_BREAK_BEFORE = /[、。，．・：；！？）」』】〕〉》ー々ゝゞぁぃぅぇぉっゃゅょァィゥェォッャュョ.,:;!?)\]}%'"]/u;
/** Characters that may not end a line (opening marks): no wrap point after them. */
const NO_BREAK_AFTER = /[（「『【〔〈《([{]/u;
/** Scripts written without spaces: a wrap point may fall between any two of their characters. */
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u3000-\u303f\uff00-\uffef]/u;
const SPACE = /^\s+$/u;

const graphemeSegmenter = new Intl.Segmenter("en", { granularity: "grapheme" });

function graphemes(text: string): string[] {
  return Array.from(graphemeSegmenter.segment(text), (part) => part.segment);
}

/** A piece between wrap points: glyphs, then the spaces after them (which may hang past the width). */
interface WrapPiece {
  ink: string;
  space: string;
}

function wrapPieces(line: string): WrapPiece[] {
  const pieces: WrapPiece[] = [];
  let prev = "";
  for (const char of graphemes(line)) {
    const current = pieces.at(-1);
    if (SPACE.test(char)) {
      if (current) current.space += char;
      else pieces.push({ ink: "", space: char });
    } else {
      const breakHere =
        !current ||
        current.space !== "" ||
        ((CJK.test(prev) || CJK.test(char)) && !NO_BREAK_BEFORE.test(char) && !NO_BREAK_AFTER.test(prev));
      if (breakHere) pieces.push({ ink: char, space: "" });
      else current.ink += char;
    }
    prev = char;
  }
  return pieces;
}

/**
 * One written line wrapped to `maxWidth`: breaks after spaces and between CJK characters. 仮: a word is cut
 * between characters only when it is wider than the line by itself. Spaces at a wrap point are dropped.
 */
function wrapLine(line: string, maxWidth: number, measure: TextMeasure): string[] {
  const out: string[] = [];
  let current = "";
  let width = 0;
  // Widths are stored to 0.01.
  const fits = (right: number) => right <= maxWidth + 0.01;
  const breakLine = () => {
    out.push(current.trimEnd());
    current = "";
    width = 0;
  };
  const add = (text: string, size: { advance: number; right: number }) => {
    if (current.trim() && !fits(width + size.right)) breakLine();
    current += text;
    width += size.advance;
  };
  for (const piece of wrapPieces(line)) {
    const ink = piece.ink ? measure(piece.ink) : { advance: 0, right: 0 };
    const chars = fits(ink.right) ? [] : graphemes(piece.ink);
    if (chars.length > 1) {
      if (current.trim()) breakLine();
      for (const char of chars) add(char, measure(char));
    } else {
      add(piece.ink, ink);
    }
    if (piece.space) {
      current += piece.space;
      width += measure(piece.space).advance;
    }
  }
  out.push(current);
  return out;
}

/** Lines of `content` wrapped to `maxWidth` (written line breaks kept). */
export function wrapText(content: string, maxWidth: number, measure: TextMeasure): string[] {
  return textLines(content).flatMap((line) => wrapLine(line, maxWidth, measure));
}

/** Distance between baselines in px. */
export function lineHeightPx(node: TextNode): number {
  return node.fontSize * (node.lineHeight ?? DEFAULT_LINE_HEIGHT);
}

export function lineBaseline(node: TextNode, index: number): number {
  return node.fontSize + index * lineHeightPx(node);
}

/**
 * True when a stored metrics key was measured for this node's current layout. The key is the layout
 * key, then (when measured in Node) the hash of the fonts that measured it, which the browser cannot check.
 */
export function metricsKeyFitsNode(key: string, node: TextNode): boolean {
  return key.startsWith(textMetricsKey(node));
}

/** Stored metrics when they still describe this node, else null. */
export function currentTextMetrics(node: TextNode): TextMetrics | null {
  return node.metrics && metricsKeyFitsNode(node.metrics.key, node) ? node.metrics : null;
}

/**
 * x offsets that align measured line ink spans [minX, maxX] (null = blank line): to each other, or within
 * 0..boxWidth when the text has a fixed width.
 */
export function alignLineXs(spans: Array<[number, number] | null>, align: TextAlign, boxWidth?: number): number[] {
  const real = spans.filter((span): span is [number, number] => Boolean(span));
  if (align === "left" || real.length === 0) return spans.map(() => 0);
  const left = boxWidth === undefined ? Math.min(...real.map((span) => span[0])) : 0;
  const width = boxWidth ?? Math.max(...real.map((span) => span[1] - span[0]));
  return spans.map((span) => {
    if (!span) return 0;
    if (align === "center") return left + width / 2 - (span[0] + span[1]) / 2;
    return left + width - span[1];
  });
}

/** Rough glyph box used before resvg has measured (browser edits, unsaved nodes). */
function estimateTextMetrics(node: TextNode): TextMetrics {
  const key = textMetricsKey(node);
  const em = node.fontSize;
  const spacing = node.letterSpacing ?? 0;
  if (node.textPath) {
    const bounds = pathDBounds(node.textPath.d);
    const box: Box4 = bounds
      ? [bounds.x - em, bounds.y - em, bounds.x + bounds.width + em, bounds.y + bounds.height + em * 0.3]
      : [0, 0, em, em];
    return { key, box, lineX: [0] };
  }
  const charWidth = em * (node.fontWeight >= 700 ? 0.66 : 0.58) + spacing;
  const measure: TextMeasure = (text) => {
    const advance = [...text].length * charWidth;
    return { advance, right: em * 0.05 + advance };
  };
  const wraps = wrapsText(node);
  const lines = wraps ? wrapText(node.content, node.width, measure) : textLines(node.content);
  const spans = lines.map((line): [number, number] | null => (line ? [em * 0.05, measure(line).right] : null));
  const lineX = alignLineXs(spans, node.textAlign ?? "left", wraps ? node.width : undefined);
  let box: Box4 | null = null;
  spans.forEach((span, index) => {
    if (!span) return;
    const base = lineBaseline(node, index);
    const line: Box4 = [span[0] + lineX[index], base - em * 0.75, span[1] + lineX[index], base + em * 0.2];
    box = box ? unionBox4(box, line) : line;
  });
  return { key, box: box ?? [0, 0, 1, em], lineX, ...(wraps ? { lines } : {}) };
}

export function unionBox4(a: Box4, b: Box4): Box4 {
  return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
}

/** Last estimate per node object: a frame reads it for the box, the drawing, and the outline. */
const estimates = new WeakMap<TextNode, TextMetrics>();

export function textMetricsOrEstimate(node: TextNode): TextMetrics {
  const current = currentTextMetrics(node);
  if (current) return current;
  const cached = estimates.get(node);
  // Measuring edits nodes in place, so the key says whether the cached estimate still fits.
  if (cached?.key === textMetricsKey(node)) return cached;
  const estimate = estimateTextMetrics(node);
  estimates.set(node, estimate);
  return estimate;
}

/** Lines as drawn: as written, or wrapped (fixed width). */
export function textLayoutLines(node: TextNode, metrics: Pick<TextMetrics, "lines"> = textMetricsOrEstimate(node)): string[] {
  return metrics.lines ?? textLines(node.content);
}

/**
 * Box of a text node: the ink box's right and bottom edges, or for fixed width the set width and
 * one line height per line.
 */
export function textBoxSize(node: TextNode, metrics: TextMetrics = textMetricsOrEstimate(node)): { width: number; height: number } {
  if (wrapsText(node)) {
    return { width: node.width, height: round2(Math.max(1, textLayoutLines(node, metrics).length * lineHeightPx(node))) };
  }
  return { width: round2(Math.max(1, metrics.box[2])), height: round2(Math.max(1, metrics.box[3])) };
}

/** Ink box in local space, from measured metrics when current. */
export function textInkBox(node: TextNode): { minX: number; minY: number; maxX: number; maxY: number } {
  const [minX, minY, maxX, maxY] = textMetricsOrEstimate(node).box;
  return { minX, minY, maxX, maxY };
}

function textAnchor(node: TextNode): string {
  if (!node.textPath) return "";
  const align = node.textAlign ?? "left";
  if (align === "center") return attr("text-anchor", "middle");
  if (align === "right") return attr("text-anchor", "end");
  return "";
}

function textPathStartOffset(node: TextNode): number {
  const spec = node.textPath;
  if (!spec) return 0;
  if (spec.startOffset !== undefined) return spec.startOffset;
  const align = node.textAlign ?? "left";
  return align === "center" ? 0.5 : align === "right" ? 1 : 0;
}

/** Font attributes shared by rendering and measuring. */
export function textFontAttrs(node: TextNode): string {
  const spacing = node.letterSpacing ? attr("letter-spacing", node.letterSpacing) : "";
  return `${attr("font-family", node.fontFamily)}${attr("font-size", node.fontSize)}${attr("font-weight", node.fontWeight)}${spacing}${textAnchor(node)} xml:space="preserve"`;
}

/**
 * Inner markup of the <text> element. `pathId` must reference a <path> in <defs> when
 * the node has textPath. `layout` (metrics) gives the lines, their x offsets, and `runs`, which
 * draw each line as separate pieces, each with its own font.
 */
export function textBodyXml(
  node: TextNode,
  { lineX, runs, lines }: Pick<TextMetrics, "lineX" | "runs" | "lines">,
  pathId?: string,
): string {
  if (node.textPath && pathId) {
    const offset = textPathStartOffset(node);
    return `<textPath href="#${escapeXml(pathId)}"${attr("startOffset", `${offset * 100}%`)}>${escapeXml(node.content.replace(/\r?\n/g, " "))}</textPath>`;
  }
  return textLayoutLines(node, { lines })
    .map((line, index) => {
      const x = lineX[index] ?? 0;
      const y = round3(lineBaseline(node, index));
      const pieces = runs?.[index] ?? [{ text: line, x: 0, fontFamily: node.fontFamily }];
      return pieces
        .map((run) => {
          const family = run.fontFamily === node.fontFamily ? "" : attr("font-family", run.fontFamily);
          return `<tspan x="${round3(x + run.x)}" y="${y}"${family}>${escapeXml(run.text)}</tspan>`;
        })
        .join("");
    })
    .join("");
}

export function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}
