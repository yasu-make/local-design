import { pathDBounds } from "./path-shape.js";
import { attr, escapeXml } from "./xml.js";
import type { DesignNode, TextAlign, TextMetrics, TextNode, TextRun } from "./types.js";

/**
 * Text layout shared by the renderer (browser + Node) and the resvg measurer (Node).
 * Line i has its baseline at fontSize + i * fontSize * lineHeight and starts at lineX[i].
 * lineX comes from measured ink boxes so textAlign lines up the drawn glyphs, not advance boxes.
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

export function textMetricsKey(node: TextNode): string {
  return JSON.stringify([
    node.content,
    node.fontFamily,
    node.fontSize,
    node.fontWeight,
    node.letterSpacing ?? 0,
    node.lineHeight ?? DEFAULT_LINE_HEIGHT,
    node.textAlign ?? "left",
    node.textPath ?? null,
  ]);
}

export function lineBaseline(node: TextNode, index: number): number {
  return node.fontSize + index * node.fontSize * (node.lineHeight ?? DEFAULT_LINE_HEIGHT);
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

/** x offsets that align measured line ink spans [minX, maxX] (null = blank line). */
export function alignLineXs(spans: Array<[number, number] | null>, align: TextAlign): number[] {
  const real = spans.filter((span): span is [number, number] => Boolean(span));
  if (align === "left" || real.length === 0) return spans.map(() => 0);
  const left = Math.min(...real.map((span) => span[0]));
  const width = Math.max(...real.map((span) => span[1] - span[0]));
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
  const lines = textLines(node.content);
  const spans = lines.map((line): [number, number] | null => {
    const chars = [...line].length;
    if (chars === 0) return null;
    const weight = node.fontWeight >= 700 ? 0.66 : 0.58;
    return [em * 0.05, em * 0.05 + chars * (em * weight + spacing)];
  });
  const lineX = alignLineXs(spans, node.textAlign ?? "left");
  let box: Box4 | null = null;
  spans.forEach((span, index) => {
    if (!span) return;
    const base = lineBaseline(node, index);
    const line: Box4 = [span[0] + lineX[index], base - em * 0.75, span[1] + lineX[index], base + em * 0.2];
    box = box ? unionBox4(box, line) : line;
  });
  return { key, box: box ?? [0, 0, 1, em], lineX };
}

export function unionBox4(a: Box4, b: Box4): Box4 {
  return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
}

export function textMetricsOrEstimate(node: TextNode): TextMetrics {
  return currentTextMetrics(node) ?? estimateTextMetrics(node);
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
 * the node has textPath. `lineX` overrides the per-line offsets (measuring uses zeros).
 * `runs` (from metrics) draws each line as separate pieces, each with its own font.
 */
export function textBodyXml(node: TextNode, lineX: number[], pathId?: string, runs?: TextRun[][]): string {
  if (node.textPath && pathId) {
    const offset = textPathStartOffset(node);
    return `<textPath href="#${escapeXml(pathId)}"${attr("startOffset", `${offset * 100}%`)}>${escapeXml(node.content.replace(/\r?\n/g, " "))}</textPath>`;
  }
  return textLines(node.content)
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
