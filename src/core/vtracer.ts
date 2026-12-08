import { createRequire } from "node:module";
import type { RgbaImage } from "./raster.js";
import { normalizeTraceOptions, type TraceLayer, type TraceOptions } from "./trace-options.js";

const require = createRequire(import.meta.url);
const vtracer = require("@visioncortex/vtracer") as {
  convertPixels: (rgba: Uint8Array, width: number, height: number, options?: Record<string, unknown>) => string;
};

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function attr(tag: string, name: string): string | null {
  const match = tag.match(new RegExp(`(?:^|\\s)${name}="([^"]*)"`, "i"));
  return match ? match[1] : null;
}

function styleFill(tag: string): string | null {
  const style = attr(tag, "style");
  if (!style) return null;
  const match = style.match(/fill\s*:\s*([^;]+)/i);
  return match ? match[1].trim() : null;
}

function parseRgb(value: string): string | null {
  const match = value.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
  if (!match) return null;
  const hex = (n: string) => Number(n).toString(16).padStart(2, "0");
  return `#${hex(match[1])}${hex(match[2])}${hex(match[3])}`.toUpperCase();
}

function normalizeFill(raw: string): string | null {
  const value = raw.trim();
  if (!value || value === "none" || value === "transparent") return null;
  if (value.startsWith("#")) {
    if (value.length === 4) {
      const r = value[1];
      const g = value[2];
      const b = value[3];
      return `#${r}${r}${g}${g}${b}${b}`.toUpperCase();
    }
    return value.slice(0, 7).toUpperCase();
  }
  return parseRgb(value)?.toUpperCase() ?? null;
}

function parseSvgPaths(svg: string): Array<{ fill: string; d: string }> {
  const layers: Array<{ fill: string; d: string }> = [];
  const re = /<path\b([^>]*)\/?>/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(svg))) {
    const tag = match[1];
    const d = attr(tag, "d");
    const fill = normalizeFill(attr(tag, "fill") ?? styleFill(tag) ?? "");
    if (!d || !fill) continue;
    layers.push({ fill, d });
  }
  return layers;
}

function cornerColor(image: RgbaImage): { r: number; g: number; b: number } | null {
  const samples = [
    [0, 0],
    [image.width - 1, 0],
    [0, image.height - 1],
    [image.width - 1, image.height - 1],
  ];
  const opaque = samples
    .map(([x, y]) => {
      const i = (y * image.width + x) * 4;
      return { r: image.data[i], g: image.data[i + 1], b: image.data[i + 2], a: image.data[i + 3] };
    })
    .filter((color) => color.a >= 128);
  if (opaque.length < 2) return null;
  const hex = (color: { r: number; g: number; b: number }) =>
    `#${color.r.toString(16).padStart(2, "0")}${color.g.toString(16).padStart(2, "0")}${color.b.toString(16).padStart(2, "0")}`.toUpperCase();
  const votes = new Map<string, { n: number; color: { r: number; g: number; b: number } }>();
  for (const color of opaque) {
    const key = hex(color);
    const existing = votes.get(key);
    if (existing) existing.n += 1;
    else votes.set(key, { n: 1, color });
  }
  let winner: { r: number; g: number; b: number } | null = null;
  let count = 0;
  for (const item of votes.values()) {
    if (item.n > count) {
      winner = item.color;
      count = item.n;
    }
  }
  return count >= 2 ? winner : null;
}

function punchBackground(image: RgbaImage): RgbaImage {
  const skip = cornerColor(image);
  if (!skip) return image;
  const data = new Uint8ClampedArray(image.data);
  for (let i = 0; i < data.length; i += 4) {
    const dr = data[i] - skip.r;
    const dg = data[i + 1] - skip.g;
    const db = data[i + 2] - skip.b;
    if (dr * dr + dg * dg + db * db <= 48 * 48) data[i + 3] = 0;
  }
  return { width: image.width, height: image.height, data };
}

function cornerFill(image: RgbaImage): string | null {
  const color = cornerColor(image);
  if (!color) return null;
  const hex = (n: number) => n.toString(16).padStart(2, "0");
  return `#${hex(color.r)}${hex(color.g)}${hex(color.b)}`.toUpperCase();
}

export function vtracerConvertOptions(options: TraceOptions = {}): Record<string, unknown> {
  const { colors, detail, smooth } = normalizeTraceOptions(options);
  return {
    clustering: "color-cluster",
    hierarchical: "stacked",
    mode: smooth <= 0 ? "polygon" : "spline",
    maxColors: colors,
    filterSpeckle: clamp(Math.round(22 / Math.sqrt(detail)), 2, 28),
    colorPrecision: 6,
    layerDifference: clamp(Math.round(36 / colors), 1, 24),
    cornerThreshold: smooth <= 0 ? 90 : clamp(80 - smooth * 6, 24, 90),
    lengthThreshold: clamp(4.5 / Math.sqrt(detail), 1, 6),
    spliceThreshold: clamp(50 - smooth * 4, 12, 80),
    simplify: smooth <= 0 ? 0 : clamp((2.6 / Math.sqrt(detail)) * (8 / colors), 0.5, 5),
    pathPrecision: colors <= 4 ? 1 : 2,
    optimize: 1,
  };
}

/** Drop sub-50% coverage (glow) so VTracer does not turn the halo into a solid fill. */
function coveredRgba(image: RgbaImage): Uint8Array {
  const out = new Uint8Array(image.data.length);
  let covered = 0;
  for (let i = 0; i < image.data.length; i += 4) {
    const a = image.data[i + 3];
    if (a < 128) continue;
    out[i] = image.data[i];
    out[i + 1] = image.data[i + 1];
    out[i + 2] = image.data[i + 2];
    out[i + 3] = 255;
    covered += 1;
  }
  if (covered > 0) return out;
  for (let i = 0; i < image.data.length; i += 4) {
    const a = image.data[i + 3];
    if (a < 28) continue;
    out[i] = image.data[i];
    out[i + 1] = image.data[i + 1];
    out[i + 2] = image.data[i + 2];
    out[i + 3] = 255;
  }
  return out;
}

export function traceRgbaImageVtracer(image: RgbaImage, options: TraceOptions = {}): TraceLayer[] {
  const { removeBackground } = normalizeTraceOptions(options);
  const source = removeBackground ? punchBackground(image) : image;
  const rgba = coveredRgba(source);
  let svg = "";
  try {
    svg = vtracer.convertPixels(rgba, image.width, image.height, vtracerConvertOptions(options));
  } catch (error) {
    throw new Error(`VTracer failed: ${error instanceof Error ? error.message : String(error)}`);
  }
  const parsed = parseSvgPaths(svg);
  const skip = removeBackground ? cornerFill(image) : null;
  const layers: TraceLayer[] = [];
  for (const item of parsed) {
    if (skip && item.fill === skip) continue;
    layers.push({ fill: item.fill.toLowerCase(), d: item.d, pixels: 1 });
  }
  if (layers.length === 0) {
    let fill = "#808080";
    for (let i = 0; i < source.data.length; i += 4) {
      if (source.data[i + 3] < 28) continue;
      const hex = (n: number) => n.toString(16).padStart(2, "0");
      fill = `#${hex(source.data[i])}${hex(source.data[i + 1])}${hex(source.data[i + 2])}`;
      break;
    }
    layers.push({ fill, d: `M 0 0 H ${image.width} V ${image.height} H 0 Z`, pixels: 1 });
  }
  return layers;
}
