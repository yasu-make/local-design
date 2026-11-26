import { PNG } from "pngjs";
import { parseHexColor } from "./color.js";
import { visualBoxInFrame } from "./export-bounds.js";
import { isGradient, paintBaseColor } from "./paint.js";
import { rasterizeSvg } from "./png.js";
import { frameToSvg } from "./svg.js";
import type { Box } from "./transform.js";
import { layoutWarnings } from "./warnings.js";
import type { DesignNode, DesignWarning, Frame, Paint, TextNode } from "./types.js";

/** WCAG large-text AA. Thumbnails are viewed small, so anything below this is hard to read. */
export const LOW_CONTRAST_RATIO = 3;

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function visibleTexts(frame: Frame): Array<{ node: TextNode; ancestors: DesignNode[] }> {
  const out: Array<{ node: TextNode; ancestors: DesignNode[] }> = [];
  const walk = (nodes: DesignNode[], ancestors: DesignNode[]) => {
    for (const node of nodes) {
      if (!node.visible) continue;
      if (node.type === "text" && node.content.trim()) out.push({ node, ancestors });
      if (node.type === "group") walk(node.children, [...ancestors, node]);
    }
  };
  walk(frame.children, []);
  return out;
}

/** Text whose drawn box (stroke and outerStroke included) crosses the frame edge. */
export function textOverflowWarnings(frame: Frame): DesignWarning[] {
  const out: DesignWarning[] = [];
  for (const { node, ancestors } of visibleTexts(frame)) {
    const box = visualBoxInFrame({ ...node, effects: (node.effects ?? []).filter((e) => e.type === "outerStroke") }, ancestors);
    if (!box) continue;
    const overflow = {
      left: round2(Math.max(0, -box.minX)),
      top: round2(Math.max(0, -box.minY)),
      right: round2(Math.max(0, box.maxX - frame.width)),
      bottom: round2(Math.max(0, box.maxY - frame.height)),
    };
    if (overflow.left + overflow.top + overflow.right + overflow.bottom < 0.5) continue;
    out.push({
      code: "text_overflow",
      id: node.id,
      box: [round2(box.minX), round2(box.minY), round2(box.maxX), round2(box.maxY)],
      overflow,
    });
  }
  return out;
}

type Rgb = { r: number; g: number; b: number };

function channel(value: number): number {
  const c = value / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

export function relativeLuminance({ r, g, b }: Rgb): number {
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

export function contrastRatio(a: Rgb, b: Rgb): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

function paintRgb(paint: Paint): Rgb | null {
  if (!paint) return null;
  if (typeof paint === "string") return parseHexColor(paint);
  if (!isGradient(paint)) {
    const base = paintBaseColor(paint);
    return base ? parseHexColor(base) : null;
  }
  if (paint.stops.length === 0) return null;
  const stops = paint.stops.map((stop) => parseHexColor(stop.color));
  const avg = (key: "r" | "g" | "b") => stops.reduce((sum, c) => sum + c[key], 0) / stops.length;
  return { r: avg("r"), g: avg("g"), b: avg("b") };
}

/** Layers from the glyph outward: fill, stroke, then outerStroke rings narrow to wide. */
function textLayers(node: TextNode): Rgb[] {
  const layers: Rgb[] = [];
  const fill = paintRgb(node.fill);
  if (fill) layers.push(fill);
  if (node.stroke && node.strokeWidth > 0 && (node.strokeAlign ?? "center") !== "inside") {
    const stroke = paintRgb(node.stroke);
    if (stroke) layers.push(stroke);
  }
  const rings = (node.effects ?? [])
    .filter((effect) => effect.type === "outerStroke" && effect.width > 0)
    .sort((a, b) => (a.type === "outerStroke" && b.type === "outerStroke" ? a.width - b.width : 0));
  for (const ring of rings) {
    if (ring.type === "outerStroke") layers.push(parseHexColor(ring.color));
  }
  return layers;
}

function hex({ r, g, b }: Rgb): string {
  const h = (n: number) => Math.round(Math.max(0, Math.min(255, n))).toString(16).padStart(2, "0");
  return `#${h(r)}${h(g)}${h(b)}`;
}

/** Paint order of every leaf node (depth-first, back to front). */
function paintOrder(nodes: DesignNode[], out = new Map<string, number>()): Map<string, number> {
  for (const node of nodes) {
    if (node.type === "group") paintOrder(node.children, out);
    else out.set(node.id, out.size);
  }
  return out;
}

/** Hide every leaf painted at or after `from`, so only what is behind that text remains. */
function hideFrom(nodes: DesignNode[], order: Map<string, number>, from: number): DesignNode[] {
  return nodes.map((node) => {
    if (node.type === "group") return { ...node, children: hideFrom(node.children, order, from) };
    return (order.get(node.id) ?? 0) >= from ? { ...node, visible: false } : node;
  });
}

function averageRgb(png: PNG, box: Box, scale: number, fallback: Rgb): Rgb {
  const x0 = Math.max(0, Math.floor(box.minX * scale));
  const y0 = Math.max(0, Math.floor(box.minY * scale));
  const x1 = Math.min(png.width, Math.ceil(box.maxX * scale));
  const y1 = Math.min(png.height, Math.ceil(box.maxY * scale));
  let r = 0;
  let g = 0;
  let b = 0;
  let n = 0;
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const i = (y * png.width + x) * 4;
      const a = png.data[i + 3] / 255;
      // Transparent export areas count as the frame background (or white when none).
      r += png.data[i] * a + fallback.r * (1 - a);
      g += png.data[i + 1] * a + fallback.g * (1 - a);
      b += png.data[i + 2] * a + fallback.b * (1 - a);
      n += 1;
    }
  }
  return n ? { r: r / n, g: g / n, b: b / n } : fallback;
}

/**
 * Text that is hard to read against what is behind it. For each text, renders the frame small with
 * that text and everything above it hidden, and averages the pixels under the text's box. A text passes
 * when any boundary from the glyph outward (fill/stroke, stroke/ring, outermost/background)
 * reaches LOW_CONTRAST_RATIO.
 */
export function lowContrastWarnings(frame: Frame, fontFiles: string[] = [], threshold = LOW_CONTRAST_RATIO): DesignWarning[] {
  const texts = visibleTexts(frame);
  if (texts.length === 0) return [];
  const scale = Math.min(1, 480 / Math.max(frame.width, frame.height));
  const background = frame.fill ? parseHexColor(frame.fill) : { r: 255, g: 255, b: 255 };
  const order = paintOrder(frame.children);
  const out: DesignWarning[] = [];
  for (const { node, ancestors } of texts) {
    const box = visualBoxInFrame({ ...node, effects: [] }, ancestors);
    const layers = textLayers(node);
    if (!box || layers.length === 0) continue;
    // Render only what is painted below this text (a stacked outline layer counts as background).
    const below = { ...frame, children: hideFrom(frame.children, order, order.get(node.id) ?? 0) };
    const svg = frameToSvg(below, { transparent: false });
    const png = PNG.sync.read(rasterizeSvg(svg, scale, frame.fill ?? undefined, fontFiles));
    const behind = averageRgb(png, box, scale, background);
    const chain = [...layers, behind];
    let best = 0;
    for (let i = 0; i + 1 < chain.length; i += 1) best = Math.max(best, contrastRatio(chain[i], chain[i + 1]));
    if (best >= threshold) continue;
    out.push({
      code: "low_contrast",
      id: node.id,
      ratio: round2(best),
      text: hex(layers[layers.length - 1]),
      background: hex(behind),
      box: [round2(box.minX), round2(box.minY), round2(box.maxX), round2(box.maxY)],
    });
  }
  return out;
}

/** Warnings returned by export: layout (near_edge/off_center) plus text overflow and contrast. */
export function exportWarnings(frame: Frame, fontFiles: string[] = []): DesignWarning[] {
  return [...layoutWarnings(frame), ...textOverflowWarnings(frame), ...lowContrastWarnings(frame, fontFiles)];
}
