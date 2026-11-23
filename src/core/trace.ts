import { DEFAULTS } from "../constants.js";
import type { RgbaImage } from "./raster.js";

export interface TraceLayer {
  fill: string;
  d: string;
  pixels: number;
}

export interface TraceOptions {
  colors?: number;
  detail?: number;
  removeBackground?: boolean;
}

interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

interface Point {
  x: number;
  y: number;
}

const ALPHA_CUTOFF = 1;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function hexByte(value: number): string {
  return Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, "0");
}

export function rgbaToHex(color: Rgba): string {
  const rgb = `#${hexByte(color.r)}${hexByte(color.g)}${hexByte(color.b)}`;
  if (color.a >= 255) return rgb;
  return `${rgb}${hexByte(color.a)}`;
}

function colorKey(color: Rgba): number {
  return ((color.r & 255) << 24) | ((color.g & 255) << 16) | ((color.b & 255) << 8) | (color.a & 255);
}

function pixelAt(image: RgbaImage, x: number, y: number): Rgba {
  const i = (y * image.width + x) * 4;
  return { r: image.data[i], g: image.data[i + 1], b: image.data[i + 2], a: image.data[i + 3] };
}

function colorDistance(a: Rgba, b: Rgba): number {
  const dr = a.r - b.r;
  const dg = a.g - b.g;
  const db = a.b - b.b;
  const da = a.a - b.a;
  return dr * dr + dg * dg + db * db + da * da;
}

function collectOpaque(image: RgbaImage): Rgba[] {
  const pixels: Rgba[] = [];
  for (let y = 0; y < image.height; y += 1) {
    for (let x = 0; x < image.width; x += 1) {
      const color = pixelAt(image, x, y);
      if (color.a < ALPHA_CUTOFF) continue;
      pixels.push(color);
    }
  }
  return pixels;
}

function uniquePalette(pixels: Rgba[]): Rgba[] {
  const seen = new Set<number>();
  const palette: Rgba[] = [];
  for (const color of pixels) {
    const key = colorKey(color);
    if (seen.has(key)) continue;
    seen.add(key);
    palette.push(color);
  }
  return palette;
}

interface Box {
  pixels: Rgba[];
  min: Rgba;
  max: Rgba;
}

function boundsOf(pixels: Rgba[]): { min: Rgba; max: Rgba } {
  const min = { r: 255, g: 255, b: 255, a: 255 };
  const max = { r: 0, g: 0, b: 0, a: 0 };
  for (const color of pixels) {
    min.r = Math.min(min.r, color.r);
    min.g = Math.min(min.g, color.g);
    min.b = Math.min(min.b, color.b);
    max.r = Math.max(max.r, color.r);
    max.g = Math.max(max.g, color.g);
    max.b = Math.max(max.b, color.b);
  }
  return { min, max };
}

function splitChannel(box: Box): "r" | "g" | "b" {
  const dr = box.max.r - box.min.r;
  const dg = box.max.g - box.min.g;
  const db = box.max.b - box.min.b;
  if (dr >= dg && dr >= db) return "r";
  if (dg >= db) return "g";
  return "b";
}

function averageColor(pixels: Rgba[]): Rgba {
  if (pixels.length === 0) return { r: 0, g: 0, b: 0, a: 255 };
  let r = 0;
  let g = 0;
  let b = 0;
  for (const color of pixels) {
    r += color.r;
    g += color.g;
    b += color.b;
  }
  const n = pixels.length;
  return { r: Math.round(r / n), g: Math.round(g / n), b: Math.round(b / n), a: 255 };
}

function medianCut(pixels: Rgba[], count: number): Rgba[] {
  if (pixels.length === 0) return [];
  const unique = uniquePalette(pixels);
  if (unique.length <= count) return unique;
  const boxes: Box[] = [{ pixels, ...boundsOf(pixels) }];
  while (boxes.length < count) {
    let widest = 0;
    let widestRange = -1;
    for (let i = 0; i < boxes.length; i += 1) {
      const box = boxes[i];
      const range = Math.max(box.max.r - box.min.r, box.max.g - box.min.g, box.max.b - box.min.b);
      if (range > widestRange && box.pixels.length > 1) {
        widestRange = range;
        widest = i;
      }
    }
    if (widestRange <= 0) break;
    const box = boxes[widest];
    const channel = splitChannel(box);
    const sorted = box.pixels.slice().sort((a, b) => a[channel] - b[channel]);
    const mid = Math.max(1, Math.floor(sorted.length / 2));
    const leftPixels = sorted.slice(0, mid);
    const rightPixels = sorted.slice(mid);
    if (rightPixels.length === 0) break;
    boxes.splice(
      widest,
      1,
      { pixels: leftPixels, ...boundsOf(leftPixels) },
      { pixels: rightPixels, ...boundsOf(rightPixels) },
    );
  }
  return boxes.map((box) => averageColor(box.pixels));
}

function nearestIndex(palette: Rgba[], color: Rgba): number {
  let best = 0;
  let bestDist = Number.POSITIVE_INFINITY;
  for (let i = 0; i < palette.length; i += 1) {
    const dist = colorDistance(palette[i], color);
    if (dist < bestDist) {
      bestDist = dist;
      best = i;
    }
  }
  return best;
}

function cornerBackground(image: RgbaImage, palette: Rgba[]): number | null {
  const samples = [
    pixelAt(image, 0, 0),
    pixelAt(image, image.width - 1, 0),
    pixelAt(image, 0, image.height - 1),
    pixelAt(image, image.width - 1, image.height - 1),
  ];
  const opaque = samples.filter((color) => color.a >= ALPHA_CUTOFF);
  if (opaque.length === 0) return null;
  const votes = new Map<number, number>();
  for (const color of opaque) {
    const index = nearestIndex(palette, color);
    votes.set(index, (votes.get(index) ?? 0) + 1);
  }
  let winner = 0;
  let count = 0;
  for (const [index, n] of votes) {
    if (n > count) {
      winner = index;
      count = n;
    }
  }
  return count >= 2 ? winner : null;
}

function downsample(image: RgbaImage, maxSide: number): RgbaImage {
  const side = Math.max(image.width, image.height);
  if (side <= maxSide) return image;
  const scale = maxSide / side;
  const width = Math.max(1, Math.round(image.width * scale));
  const height = Math.max(1, Math.round(image.height * scale));
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const srcY = Math.min(image.height - 1, Math.round((y + 0.5) * (image.height / height) - 0.5));
    for (let x = 0; x < width; x += 1) {
      const srcX = Math.min(image.width - 1, Math.round((x + 0.5) * (image.width / width) - 0.5));
      const src = (srcY * image.width + srcX) * 4;
      const dst = (y * width + x) * 4;
      data[dst] = image.data[src];
      data[dst + 1] = image.data[src + 1];
      data[dst + 2] = image.data[src + 2];
      data[dst + 3] = image.data[src + 3];
    }
  }
  return { width, height, data };
}

function pointKey(x: number, y: number): number {
  return ((x & 0xffff) << 16) | (y & 0xffff);
}

function stitchLoops(mask: Uint8Array, width: number, height: number): Point[][] {
  const at = (x: number, y: number): boolean => {
    if (x < 0 || y < 0 || x >= width || y >= height) return false;
    return mask[y * width + x] === 1;
  };
  const outgoing = new Map<number, number[]>();
  const addEdge = (ax: number, ay: number, bx: number, by: number) => {
    const from = pointKey(ax, ay);
    const list = outgoing.get(from);
    const packed = pointKey(bx, by);
    if (list) list.push(packed);
    else outgoing.set(from, [packed]);
  };
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (!at(x, y)) continue;
      if (!at(x, y - 1)) addEdge(x, y, x + 1, y);
      if (!at(x + 1, y)) addEdge(x + 1, y, x + 1, y + 1);
      if (!at(x, y + 1)) addEdge(x + 1, y + 1, x, y + 1);
      if (!at(x - 1, y)) addEdge(x, y + 1, x, y);
    }
  }

  const used = new Set<string>();
  const loops: Point[][] = [];
  for (const [from, tos] of outgoing) {
    const ax = (from >>> 16) & 0xffff;
    const ay = from & 0xffff;
    for (const packed of tos) {
      const bx = (packed >>> 16) & 0xffff;
      const by = packed & 0xffff;
      const startMark = `${from}:${packed}`;
      if (used.has(startMark)) continue;
      const loop: Point[] = [{ x: ax, y: ay }];
      let nx = bx;
      let ny = by;
      let fromKey = from;
      const limit = width * height * 8 + 8;
      for (let step = 0; step < limit; step += 1) {
        used.add(`${fromKey}:${pointKey(nx, ny)}`);
        if (nx === ax && ny === ay) break;
        loop.push({ x: nx, y: ny });
        const nexts = outgoing.get(pointKey(nx, ny)) ?? [];
        let found: number | undefined;
        for (const candidate of nexts) {
          if (!used.has(`${pointKey(nx, ny)}:${candidate}`)) {
            found = candidate;
            break;
          }
        }
        if (found === undefined) break;
        fromKey = pointKey(nx, ny);
        nx = (found >>> 16) & 0xffff;
        ny = found & 0xffff;
      }
      if (loop.length >= 3) loops.push(loop);
    }
  }
  return loops;
}

function collinear(a: Point, b: Point, c: Point): boolean {
  return (b.x - a.x) * (c.y - a.y) === (b.y - a.y) * (c.x - a.x);
}

function collapseColinear(loop: Point[]): Point[] {
  if (loop.length < 4) return loop;
  const out: Point[] = [];
  for (let i = 0; i < loop.length; i += 1) {
    const prev = out.length === 0 ? loop[loop.length - 1] : out[out.length - 1];
    const curr = loop[i];
    const next = loop[(i + 1) % loop.length];
    if (collinear(prev, curr, next)) continue;
    out.push(curr);
  }
  return out.length >= 3 ? out : loop;
}

function perpendicularDistance(point: Point, start: Point, end: Point): number {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  if (dx === 0 && dy === 0) return Math.hypot(point.x - start.x, point.y - start.y);
  const t = ((point.x - start.x) * dx + (point.y - start.y) * dy) / (dx * dx + dy * dy);
  const px = start.x + t * dx;
  const py = start.y + t * dy;
  return Math.hypot(point.x - px, point.y - py);
}

function rdp(points: Point[], epsilon: number): Point[] {
  if (points.length <= 3 || epsilon <= 0) return points;
  let maxDist = 0;
  let index = 0;
  const last = points.length - 1;
  for (let i = 1; i < last; i += 1) {
    const dist = perpendicularDistance(points[i], points[0], points[last]);
    if (dist > maxDist) {
      maxDist = dist;
      index = i;
    }
  }
  if (maxDist <= epsilon) return [points[0], points[last]];
  const left = rdp(points.slice(0, index + 1), epsilon);
  const right = rdp(points.slice(index), epsilon);
  return [...left.slice(0, -1), ...right];
}

function simplifyLoop(loop: Point[], epsilon: number): Point[] {
  const collapsed = collapseColinear(loop);
  if (epsilon <= 0 || collapsed.length <= 4) return collapsed;
  const open = [...collapsed, collapsed[0]];
  const simplified = rdp(open, epsilon);
  if (simplified.length >= 2 && simplified[0].x === simplified[simplified.length - 1].x && simplified[0].y === simplified[simplified.length - 1].y) {
    simplified.pop();
  }
  const next = collapseColinear(simplified);
  return next.length >= 3 ? next : collapsed;
}

function formatCoord(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2).replace(/\.?0+$/, "");
}

function loopToPath(loop: Point[], scaleX: number, scaleY: number): string {
  const pts = loop.map((point) => ({ x: point.x * scaleX, y: point.y * scaleY }));
  let d = `M ${formatCoord(pts[0].x)} ${formatCoord(pts[0].y)}`;
  for (let i = 1; i < pts.length; i += 1) {
    const prev = pts[i - 1];
    const curr = pts[i];
    if (curr.x === prev.x) d += ` V ${formatCoord(curr.y)}`;
    else if (curr.y === prev.y) d += ` H ${formatCoord(curr.x)}`;
    else d += ` L ${formatCoord(curr.x)} ${formatCoord(curr.y)}`;
  }
  return `${d} Z`;
}

const MAX_TRACE_SIDE = 1024;

export function normalizeTraceOptions(options: TraceOptions = {}): {
  colors: number;
  detail: number;
  removeBackground: boolean;
  epsilon: number;
} {
  const colors = clamp(
    Math.round(options.colors ?? DEFAULTS.vectorizeColors),
    DEFAULTS.vectorizeColorsMin,
    DEFAULTS.vectorizeColorsMax,
  );
  const detail = clamp(options.detail ?? DEFAULTS.vectorizeDetail, DEFAULTS.vectorizeDetailMin, DEFAULTS.vectorizeDetailMax);
  if (!Number.isFinite(colors) || !Number.isFinite(detail)) {
    throw new Error("colors and detail must be finite numbers");
  }
  return {
    colors,
    detail,
    removeBackground: Boolean(options.removeBackground),
    epsilon: Math.max(0, 4 / detail - 0.5),
  };
}

export function traceRgbaImage(image: RgbaImage, options: TraceOptions = {}): TraceLayer[] {
  const { colors, removeBackground, epsilon } = normalizeTraceOptions(options);
  const source = downsample(image, MAX_TRACE_SIDE);
  const opaque = collectOpaque(source);
  if (opaque.length === 0) return [];
  const palette = medianCut(opaque, colors);
  const skip = removeBackground ? cornerBackground(source, palette) : null;
  const counts = new Array<number>(palette.length).fill(0);
  const indices = new Int16Array(source.width * source.height);
  indices.fill(-1);
  for (let y = 0; y < source.height; y += 1) {
    for (let x = 0; x < source.width; x += 1) {
      const color = pixelAt(source, x, y);
      if (color.a < ALPHA_CUTOFF) continue;
      const index = nearestIndex(palette, color);
      if (skip !== null && index === skip) continue;
      indices[y * source.width + x] = index;
      counts[index] += 1;
    }
  }

  const layers: TraceLayer[] = [];
  const order = palette
    .map((_, index) => index)
    .filter((index) => counts[index] > 0)
    .sort((a, b) => counts[b] - counts[a]);

  for (const index of order) {
    const mask = new Uint8Array(source.width * source.height);
    for (let i = 0; i < indices.length; i += 1) {
      if (indices[i] === index) mask[i] = 1;
    }
    const loops = stitchLoops(mask, source.width, source.height)
      .map((loop) => simplifyLoop(loop, epsilon))
      .filter((loop) => loop.length >= 3);
    if (loops.length === 0) continue;
    const d = loops.map((loop) => loopToPath(loop, 1, 1)).join(" ");
    layers.push({ fill: rgbaToHex(palette[index]), d, pixels: counts[index] });
  }
  return layers;
}
