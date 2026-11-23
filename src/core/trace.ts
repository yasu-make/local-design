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
  smooth?: number;
  removeBackground?: boolean;
}

interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

interface Lab {
  L: number;
  a: number;
  b: number;
}

interface Point {
  x: number;
  y: number;
}

interface ColorBin {
  r: number;
  g: number;
  b: number;
  L: number;
  a: number;
  bLab: number;
  n: number;
}

interface BinBox {
  bins: ColorBin[];
  n: number;
  min: Lab;
  max: Lab;
}

/** Below this alpha the pixel is treated as empty (fallback only). */
const ALPHA_CLEAR = 28;
/** 50% coverage vs empty: region boundaries sit on the AA transition. */
const ALPHA_COVER = 128;
/** At/above this alpha the pixel votes for the palette (ignores glow). */
const ALPHA_SOLID = 208;
/** Dark-AA pixels at or below this luma join the outline, not glow. */
const OUTLINE_LUMA = 80;
const EMPTY_LABEL = -1;
const MAX_TRACE_SIDE = 640;
const NEIGHBOR4: Array<[number, number]> = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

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

function srgbToLinear(channel: number): number {
  const s = channel / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function rgbToLab(r: number, g: number, b: number): Lab {
  const R = srgbToLinear(r);
  const G = srgbToLinear(g);
  const B = srgbToLinear(b);
  const x = R * 0.4124564 + G * 0.3575761 + B * 0.1804375;
  const y = R * 0.2126729 + G * 0.7151522 + B * 0.072175;
  const z = R * 0.0193339 + G * 0.119192 + B * 0.9503041;
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const fx = f(x / 0.95047);
  const fy = f(y);
  const fz = f(z / 1.08883);
  return { L: 116 * fy - 16, a: 500 * (fx - fy), b: 200 * (fy - fz) };
}

function labDistance(a: Lab, b: Lab): number {
  const dL = a.L - b.L;
  const da = a.a - b.a;
  const db = a.b - b.b;
  return dL * dL + da * da + db * db;
}

function pixelAt(image: RgbaImage, x: number, y: number): Rgba {
  const i = (y * image.width + x) * 4;
  return { r: image.data[i], g: image.data[i + 1], b: image.data[i + 2], a: image.data[i + 3] };
}

function lumaOf(color: Rgba): number {
  return 0.2126 * color.r + 0.7152 * color.g + 0.0722 * color.b;
}

function darkestPaletteIndex(palette: Rgba[]): number | null {
  let best: number | null = null;
  let bestLuma = OUTLINE_LUMA;
  for (let i = 0; i < palette.length; i += 1) {
    const value = lumaOf(palette[i]);
    if (value <= bestLuma) {
      bestLuma = value;
      best = i;
    }
  }
  return best;
}

function packedRgb(r: number, g: number, b: number): number {
  return ((r & 255) << 16) | ((g & 255) << 8) | (b & 255);
}

function uniqueSolidColors(image: RgbaImage, minAlpha: number): Rgba[] {
  const seen = new Set<number>();
  const palette: Rgba[] = [];
  for (let y = 0; y < image.height; y += 1) {
    for (let x = 0; x < image.width; x += 1) {
      const color = pixelAt(image, x, y);
      if (color.a < minAlpha) continue;
      const key = packedRgb(color.r, color.g, color.b);
      if (seen.has(key)) continue;
      seen.add(key);
      palette.push({ r: color.r, g: color.g, b: color.b, a: 255 });
    }
  }
  return palette;
}

function collectBins(image: RgbaImage, minAlpha: number): ColorBin[] {
  const bins = new Map<number, ColorBin>();
  for (let y = 0; y < image.height; y += 1) {
    for (let x = 0; x < image.width; x += 1) {
      const color = pixelAt(image, x, y);
      if (color.a < minAlpha) continue;
      const key = ((color.r >> 3) << 10) | ((color.g >> 3) << 5) | (color.b >> 3);
      const existing = bins.get(key);
      if (existing) {
        existing.r += color.r;
        existing.g += color.g;
        existing.b += color.b;
        existing.n += 1;
      } else {
        bins.set(key, { r: color.r, g: color.g, b: color.b, L: 0, a: 0, bLab: 0, n: 1 });
      }
    }
  }
  const out: ColorBin[] = [];
  for (const bin of bins.values()) {
    const r = bin.r / bin.n;
    const g = bin.g / bin.n;
    const b = bin.b / bin.n;
    const lab = rgbToLab(r, g, b);
    out.push({ r, g, b, L: lab.L, a: lab.a, bLab: lab.b, n: bin.n });
  }
  return out;
}

function boundsOfBins(bins: ColorBin[]): { min: Lab; max: Lab; n: number } {
  const min = { L: Infinity, a: Infinity, b: Infinity };
  const max = { L: -Infinity, a: -Infinity, b: -Infinity };
  let n = 0;
  for (const bin of bins) {
    n += bin.n;
    min.L = Math.min(min.L, bin.L);
    min.a = Math.min(min.a, bin.a);
    min.b = Math.min(min.b, bin.bLab);
    max.L = Math.max(max.L, bin.L);
    max.a = Math.max(max.a, bin.a);
    max.b = Math.max(max.b, bin.bLab);
  }
  return { min, max, n };
}

function splitLabChannel(box: BinBox): keyof Lab {
  const dL = box.max.L - box.min.L;
  const da = box.max.a - box.min.a;
  const db = box.max.b - box.min.b;
  if (dL >= da && dL >= db) return "L";
  if (da >= db) return "a";
  return "b";
}

function binChannel(bin: ColorBin, channel: keyof Lab): number {
  if (channel === "L") return bin.L;
  if (channel === "a") return bin.a;
  return bin.bLab;
}

function averageBinColor(bins: ColorBin[]): Rgba {
  let r = 0;
  let g = 0;
  let b = 0;
  let n = 0;
  for (const bin of bins) {
    r += bin.r * bin.n;
    g += bin.g * bin.n;
    b += bin.b * bin.n;
    n += bin.n;
  }
  if (n === 0) return { r: 0, g: 0, b: 0, a: 255 };
  return { r: Math.round(r / n), g: Math.round(g / n), b: Math.round(b / n), a: 255 };
}

function medianCutBins(bins: ColorBin[], count: number): Rgba[] {
  if (bins.length === 0) return [];
  if (bins.length <= count) return bins.map((bin) => averageBinColor([bin]));
  const boxes: BinBox[] = [{ bins, ...boundsOfBins(bins) }];
  while (boxes.length < count) {
    let widest = 0;
    let widestRange = -1;
    for (let i = 0; i < boxes.length; i += 1) {
      const box = boxes[i];
      const range = Math.max(box.max.L - box.min.L, box.max.a - box.min.a, box.max.b - box.min.b);
      if (range > widestRange && box.bins.length > 1) {
        widestRange = range;
        widest = i;
      }
    }
    if (widestRange <= 0.5) break;
    const box = boxes[widest];
    const channel = splitLabChannel(box);
    const sorted = box.bins.slice().sort((a, b) => binChannel(a, channel) - binChannel(b, channel));
    const half = box.n / 2;
    let running = 0;
    let mid = 1;
    for (let i = 0; i < sorted.length - 1; i += 1) {
      running += sorted[i].n;
      mid = i + 1;
      if (running >= half) break;
    }
    const leftBins = sorted.slice(0, mid);
    const rightBins = sorted.slice(mid);
    if (leftBins.length === 0 || rightBins.length === 0) break;
    boxes.splice(widest, 1, { bins: leftBins, ...boundsOfBins(leftBins) }, { bins: rightBins, ...boundsOfBins(rightBins) });
  }
  return boxes.map((box) => averageBinColor(box.bins));
}

function paletteLabs(palette: Rgba[]): Lab[] {
  return palette.map((color) => rgbToLab(color.r, color.g, color.b));
}

function nearestPaletteIndex(labs: Lab[], lab: Lab): number {
  let best = 0;
  let bestDist = Number.POSITIVE_INFINITY;
  for (let i = 0; i < labs.length; i += 1) {
    const dist = labDistance(labs[i], lab);
    if (dist < bestDist) {
      bestDist = dist;
      best = i;
    }
  }
  return best;
}

function refinePalette(image: RgbaImage, palette: Rgba[], minAlpha: number, iterations: number): Rgba[] {
  if (palette.length === 0) return palette;
  let current = palette.map((color) => ({ ...color }));
  for (let iter = 0; iter < iterations; iter += 1) {
    const labs = paletteLabs(current);
    const sums = current.map(() => ({ r: 0, g: 0, b: 0, n: 0 }));
    for (let y = 0; y < image.height; y += 1) {
      for (let x = 0; x < image.width; x += 1) {
        const color = pixelAt(image, x, y);
        if (color.a < minAlpha) continue;
        const index = nearestPaletteIndex(labs, rgbToLab(color.r, color.g, color.b));
        sums[index].r += color.r;
        sums[index].g += color.g;
        sums[index].b += color.b;
        sums[index].n += 1;
      }
    }
    current = current.map((color, index) => {
      const sum = sums[index];
      if (sum.n === 0) return color;
      return {
        r: Math.round(sum.r / sum.n),
        g: Math.round(sum.g / sum.n),
        b: Math.round(sum.b / sum.n),
        a: 255,
      };
    });
  }
  return current;
}

function mergeCloseColors(palette: Rgba[], maxDeltaE: number): Rgba[] {
  if (palette.length <= 1) return palette;
  const colors = palette.map((color) => ({ ...color }));
  let labs = paletteLabs(colors);
  let merged = true;
  while (merged && colors.length > 2) {
    merged = false;
    let bestI = 0;
    let bestJ = 1;
    let bestDist = Number.POSITIVE_INFINITY;
    for (let i = 0; i < colors.length; i += 1) {
      for (let j = i + 1; j < colors.length; j += 1) {
        const dist = Math.sqrt(labDistance(labs[i], labs[j]));
        if (dist < bestDist) {
          bestDist = dist;
          bestI = i;
          bestJ = j;
        }
      }
    }
    if (bestDist > maxDeltaE) break;
    const a = colors[bestI];
    const b = colors[bestJ];
    colors[bestI] = {
      r: Math.round((a.r + b.r) / 2),
      g: Math.round((a.g + b.g) / 2),
      b: Math.round((a.b + b.b) / 2),
      a: 255,
    };
    colors.splice(bestJ, 1);
    labs = paletteLabs(colors);
    merged = true;
  }
  return colors;
}

function buildPalette(image: RgbaImage, colors: number): Rgba[] {
  let solid = uniqueSolidColors(image, ALPHA_SOLID);
  let sampleAlpha = ALPHA_SOLID;
  if (solid.length === 0) {
    solid = uniqueSolidColors(image, ALPHA_CLEAR);
    sampleAlpha = ALPHA_CLEAR;
  }
  if (solid.length === 0) return [];
  if (solid.length <= colors) return solid;
  const bins = collectBins(image, sampleAlpha);
  const cut = medianCutBins(bins, colors);
  const refined = refinePalette(image, cut, sampleAlpha, 2);
  return mergeCloseColors(refined, 4);
}

function cornerBackground(image: RgbaImage, palette: Rgba[]): number | null {
  const labs = paletteLabs(palette);
  const samples = [
    pixelAt(image, 0, 0),
    pixelAt(image, image.width - 1, 0),
    pixelAt(image, 0, image.height - 1),
    pixelAt(image, image.width - 1, image.height - 1),
  ];
  const opaque = samples.filter((color) => color.a >= ALPHA_CLEAR);
  if (opaque.length === 0) return null;
  const votes = new Map<number, number>();
  for (const color of opaque) {
    const index = nearestPaletteIndex(labs, rgbToLab(color.r, color.g, color.b));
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
  const scaleX = image.width / width;
  const scaleY = image.height / height;
  for (let y = 0; y < height; y += 1) {
    const srcY0 = Math.floor(y * scaleY);
    const srcY1 = Math.max(srcY0 + 1, Math.min(image.height, Math.round((y + 1) * scaleY)));
    for (let x = 0; x < width; x += 1) {
      const srcX0 = Math.floor(x * scaleX);
      const srcX1 = Math.max(srcX0 + 1, Math.min(image.width, Math.round((x + 1) * scaleX)));
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let n = 0;
      for (let sy = srcY0; sy < srcY1; sy += 1) {
        for (let sx = srcX0; sx < srcX1; sx += 1) {
          const src = (sy * image.width + sx) * 4;
          const pa = image.data[src + 3];
          r += image.data[src] * pa;
          g += image.data[src + 1] * pa;
          b += image.data[src + 2] * pa;
          a += pa;
          n += 1;
        }
      }
      const dst = (y * width + x) * 4;
      if (a <= 0) {
        data[dst + 3] = 0;
        continue;
      }
      data[dst] = Math.round(r / a);
      data[dst + 1] = Math.round(g / a);
      data[dst + 2] = Math.round(b / a);
      data[dst + 3] = Math.round(a / n);
    }
  }
  return { width, height, data };
}

function classifyPixels(image: RgbaImage, palette: Rgba[], skip: number | null, minAlpha: number): Int16Array {
  const labs = paletteLabs(palette);
  const labels = new Int16Array(image.width * image.height);
  for (let y = 0; y < image.height; y += 1) {
    for (let x = 0; x < image.width; x += 1) {
      const i = y * image.width + x;
      const color = pixelAt(image, x, y);
      if (color.a < minAlpha) {
        labels[i] = EMPTY_LABEL;
        continue;
      }
      const index = nearestPaletteIndex(labs, rgbToLab(color.r, color.g, color.b));
      labels[i] = skip !== null && index === skip ? EMPTY_LABEL : index;
    }
  }
  return labels;
}

function classifyCovered(image: RgbaImage, palette: Rgba[], skip: number | null): Int16Array {
  const labs = paletteLabs(palette);
  const darkIndex = darkestPaletteIndex(palette);
  const labels = new Int16Array(image.width * image.height);
  let covered = 0;
  for (let y = 0; y < image.height; y += 1) {
    for (let x = 0; x < image.width; x += 1) {
      const i = y * image.width + x;
      const color = pixelAt(image, x, y);
      if (color.a < ALPHA_CLEAR) {
        labels[i] = EMPTY_LABEL;
        continue;
      }
      const luma = lumaOf(color);
      if (
        darkIndex !== null &&
        skip !== darkIndex &&
        luma <= OUTLINE_LUMA &&
        color.a >= 48
      ) {
        labels[i] = darkIndex;
        covered += 1;
        continue;
      }
      if (color.a < ALPHA_COVER) {
        labels[i] = EMPTY_LABEL;
        continue;
      }
      const index = nearestPaletteIndex(labs, rgbToLab(color.r, color.g, color.b));
      labels[i] = skip !== null && index === skip ? EMPTY_LABEL : index;
      if (labels[i] >= 0) covered += 1;
    }
  }
  if (covered > 0) return labels;
  return classifyPixels(image, palette, skip, ALPHA_CLEAR);
}

function majoritySmooth(mask: Uint8Array, width: number, height: number, passes: number): Uint8Array {
  let current = new Uint8Array(mask);
  for (let pass = 0; pass < passes; pass += 1) {
    const next = new Uint8Array(current);
    for (let y = 1; y < height - 1; y += 1) {
      for (let x = 1; x < width - 1; x += 1) {
        let n = 0;
        for (let dy = -1; dy <= 1; dy += 1) {
          for (let dx = -1; dx <= 1; dx += 1) {
            n += current[(y + dy) * width + (x + dx)];
          }
        }
        next[y * width + x] = n >= 5 ? 1 : 0;
      }
    }
    current = next;
  }
  return current;
}

function dilateIntoLabeled(
  mask: Uint8Array,
  labels: Int16Array,
  width: number,
  height: number,
  passes: number,
): Uint8Array {
  let current = new Uint8Array(mask);
  for (let pass = 0; pass < passes; pass += 1) {
    const next = new Uint8Array(current);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const i = y * width + x;
        if (current[i] || labels[i] < 0) continue;
        for (const [dx, dy] of NEIGHBOR4) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          if (current[ny * width + nx]) {
            next[i] = 1;
            break;
          }
        }
      }
    }
    current = next;
  }
  return current;
}

/** Seal transparent tears between two color regions without filling true exterior holes. */
function fillSharedBoundaryGaps(
  labels: Int16Array,
  width: number,
  height: number,
  palette: Rgba[],
): void {
  const seen = new Uint8Array(labels.length);
  const qx = new Int32Array(labels.length);
  const qy = new Int32Array(labels.length);
  for (let start = 0; start < labels.length; start += 1) {
    if (seen[start] || labels[start] !== EMPTY_LABEL) continue;
    let head = 0;
    let tail = 1;
    qx[0] = start % width;
    qy[0] = (start / width) | 0;
    seen[start] = 1;
    const pixels: number[] = [];
    let touchesBorder = false;
    const neighborCounts = new Map<number, number>();
    while (head < tail) {
      const x = qx[head];
      const y = qy[head];
      head += 1;
      const index = y * width + x;
      pixels.push(index);
      if (x === 0 || y === 0 || x === width - 1 || y === height - 1) touchesBorder = true;
      for (const [dx, dy] of NEIGHBOR4) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        const ni = ny * width + nx;
        const neighbor = labels[ni];
        if (neighbor === EMPTY_LABEL) {
          if (seen[ni]) continue;
          seen[ni] = 1;
          qx[tail] = nx;
          qy[tail] = ny;
          tail += 1;
          continue;
        }
        if (neighbor >= 0) neighborCounts.set(neighbor, (neighborCounts.get(neighbor) ?? 0) + 1);
      }
    }
    if (touchesBorder) continue;
    if (neighborCounts.size < 2 && pixels.length >= 24) continue;
    let best = EMPTY_LABEL;
    let bestLuma = -1;
    let bestCount = 0;
    for (const [label, count] of neighborCounts) {
      const luma = lumaOf(palette[label]);
      if (luma > bestLuma || (luma === bestLuma && count > bestCount)) {
        best = label;
        bestLuma = luma;
        bestCount = count;
      }
    }
    if (best < 0) continue;
    for (const index of pixels) labels[index] = best;
  }
}

function majorityNeighbor(
  labels: Int16Array,
  width: number,
  height: number,
  pixels: number[],
  self: number,
): number {
  const votes = new Map<number, number>();
  for (const index of pixels) {
    const x = index % width;
    const y = (index / width) | 0;
    for (const [dx, dy] of NEIGHBOR4) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
      const neighbor = labels[ny * width + nx];
      if (neighbor === self) continue;
      votes.set(neighbor, (votes.get(neighbor) ?? 0) + 1);
    }
  }
  let best = EMPTY_LABEL;
  let bestCount = 0;
  for (const [label, count] of votes) {
    const opaqueBias = label >= 0 ? 2 : 0;
    const score = count + opaqueBias;
    if (score > bestCount || (score === bestCount && label > best)) {
      best = label;
      bestCount = score;
    }
  }
  return bestCount > 0 ? best : EMPTY_LABEL;
}

function removeSpeckles(labels: Int16Array, width: number, height: number, minArea: number): void {
  for (let pass = 0; pass < 4; pass += 1) {
    const seen = new Uint8Array(labels.length);
    const qx = new Int32Array(labels.length);
    const qy = new Int32Array(labels.length);
    let changed = 0;
    for (let start = 0; start < labels.length; start += 1) {
      if (seen[start]) continue;
      const self = labels[start];
      let head = 0;
      let tail = 1;
      qx[0] = start % width;
      qy[0] = (start / width) | 0;
      seen[start] = 1;
      const pixels: number[] = [];
      let touchesBorder = false;
      while (head < tail) {
        const x = qx[head];
        const y = qy[head];
        head += 1;
        const index = y * width + x;
        pixels.push(index);
        if (x === 0 || y === 0 || x === width - 1 || y === height - 1) touchesBorder = true;
        for (const [dx, dy] of NEIGHBOR4) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          const ni = ny * width + nx;
          if (seen[ni] || labels[ni] !== self) continue;
          seen[ni] = 1;
          qx[tail] = nx;
          qy[tail] = ny;
          tail += 1;
        }
      }
      const isHole = self === EMPTY_LABEL && !touchesBorder;
      const isSpeck = self >= 0 && pixels.length < minArea;
      const isInteriorDust = isHole && pixels.length < minArea;
      if (!isSpeck && !isInteriorDust) continue;
      const next = majorityNeighbor(labels, width, height, pixels, self);
      if (next === self) continue;
      for (const index of pixels) labels[index] = next;
      changed += 1;
    }
    if (changed === 0) break;
  }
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

function perpendicularDistance(point: Point, start: Point, end: Point): number {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  if (dx === 0 && dy === 0) return Math.hypot(point.x - start.x, point.y - start.y);
  const t = ((point.x - start.x) * dx + (point.y - start.y) * dy) / (dx * dx + dy * dy);
  const px = start.x + t * dx;
  const py = start.y + t * dy;
  return Math.hypot(point.x - px, point.y - py);
}

function collapseColinear(loop: Point[], tolerance: number): Point[] {
  if (loop.length < 4) return loop;
  const out: Point[] = [];
  for (let i = 0; i < loop.length; i += 1) {
    const prev = out.length === 0 ? loop[loop.length - 1] : out[out.length - 1];
    const curr = loop[i];
    const next = loop[(i + 1) % loop.length];
    if (perpendicularDistance(curr, prev, next) <= tolerance) continue;
    out.push(curr);
  }
  return out.length >= 3 ? out : loop;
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

function signedLoopArea(loop: Point[]): number {
  let area = 0;
  for (let i = 0; i < loop.length; i += 1) {
    const curr = loop[i];
    const next = loop[(i + 1) % loop.length];
    area += curr.x * next.y - next.x * curr.y;
  }
  return area / 2;
}

function loopArea(loop: Point[]): number {
  return Math.abs(signedLoopArea(loop));
}

function simplifyLoop(loop: Point[], epsilon: number): Point[] {
  const collapsed = collapseColinear(loop, Math.max(0.35, epsilon * 0.25));
  if (collapsed.length <= 3) return collapsed;
  const open = [...collapsed, collapsed[0]];
  const simplified = rdp(open, epsilon);
  if (
    simplified.length >= 2 &&
    simplified[0].x === simplified[simplified.length - 1].x &&
    simplified[0].y === simplified[simplified.length - 1].y
  ) {
    simplified.pop();
  }
  const next = collapseColinear(simplified, Math.max(0.35, epsilon * 0.25));
  return next.length >= 3 ? next : collapsed;
}

function simplifyToBudget(loop: Point[], epsilon: number, maxPoints: number): Point[] {
  let eps = epsilon;
  let simplified = simplifyLoop(loop, eps);
  while (simplified.length > maxPoints && eps < 12) {
    eps *= 1.3;
    simplified = simplifyLoop(loop, eps);
  }
  return simplified;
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

function closedCubicPath(points: Point[]): string {
  let d = `M ${formatCoord(points[0].x)} ${formatCoord(points[0].y)}`;
  const n = points.length;
  for (let i = 0; i < n; i += 1) {
    const p0 = points[(i - 1 + n) % n];
    const p1 = points[i];
    const p2 = points[(i + 1) % n];
    const p3 = points[(i + 2) % n];
    const c1x = p1.x + (p2.x - p0.x) / 10;
    const c1y = p1.y + (p2.y - p0.y) / 10;
    const c2x = p2.x - (p3.x - p1.x) / 10;
    const c2y = p2.y - (p3.y - p1.y) / 10;
    d += ` C ${formatCoord(c1x)} ${formatCoord(c1y)} ${formatCoord(c2x)} ${formatCoord(c2y)} ${formatCoord(p2.x)} ${formatCoord(p2.y)}`;
  }
  return `${d} Z`;
}

function loopToFittedPath(
  loop: Point[],
  scaleX: number,
  scaleY: number,
  smoothPasses: number,
  epsilon: number,
): string {
  const scaled = loop.map((point) => ({ x: point.x * scaleX, y: point.y * scaleY }));
  if (smoothPasses <= 0 || scaled.length <= 4) return loopToPath(loop, scaleX, scaleY);
  const hole = signedLoopArea(loop) < 0;
  const adaptive = Math.min(hole ? 1.3 : 1.7, Math.max(0.7, scaled.length / 450));
  const fitEpsilon = Math.max(epsilon, adaptive);
  const simplified = simplifyToBudget(scaled, fitEpsilon, hole ? 52 : 64);
  if (simplified.length < 3) return loopToPath(loop, scaleX, scaleY);
  return closedCubicPath(simplified);
}

export function normalizeTraceOptions(options: TraceOptions = {}): {
  colors: number;
  detail: number;
  smooth: number;
  removeBackground: boolean;
  epsilon: number;
  smoothPasses: number;
} {
  const colors = clamp(
    Math.round(options.colors ?? DEFAULTS.vectorizeColors),
    DEFAULTS.vectorizeColorsMin,
    DEFAULTS.vectorizeColorsMax,
  );
  const detail = clamp(options.detail ?? DEFAULTS.vectorizeDetail, DEFAULTS.vectorizeDetailMin, DEFAULTS.vectorizeDetailMax);
  const smooth = clamp(options.smooth ?? DEFAULTS.vectorizeSmooth, DEFAULTS.vectorizeSmoothMin, DEFAULTS.vectorizeSmoothMax);
  if (!Number.isFinite(colors) || !Number.isFinite(detail) || !Number.isFinite(smooth)) {
    throw new Error("colors, detail, and smooth must be finite numbers");
  }
  return {
    colors,
    detail,
    smooth,
    removeBackground: Boolean(options.removeBackground),
    epsilon: Math.max(0.35, 1.15 / Math.sqrt(detail)),
    smoothPasses: smooth <= 0 ? 0 : Math.min(8, Math.max(3, Math.round(smooth) + 1)),
  };
}

function minSpeckleArea(width: number, height: number, detail: number, opaqueCount: number): number {
  const scaled = Math.max(4, Math.round(width * height * 0.00022 * (5 / Math.max(detail, 0.2))));
  const cap = Math.max(1, Math.floor(opaqueCount * 0.04));
  return Math.max(1, Math.min(scaled, cap));
}

export function traceRgbaImage(image: RgbaImage, options: TraceOptions = {}): TraceLayer[] {
  const { colors, detail, removeBackground, epsilon, smoothPasses } = normalizeTraceOptions(options);
  const source = downsample(image, MAX_TRACE_SIDE);
  const palette = buildPalette(source, colors);
  if (palette.length === 0) return [];
  const skip = removeBackground ? cornerBackground(source, palette) : null;
  const labels = classifyCovered(source, palette, skip);
  let opaqueCount = 0;
  for (let i = 0; i < labels.length; i += 1) {
    if (labels[i] >= 0) opaqueCount += 1;
  }
  if (opaqueCount === 0) return [];
  removeSpeckles(labels, source.width, source.height, minSpeckleArea(source.width, source.height, detail, opaqueCount));
  fillSharedBoundaryGaps(labels, source.width, source.height, palette);

  const counts = new Array<number>(palette.length).fill(0);
  for (let i = 0; i < labels.length; i += 1) {
    const index = labels[i];
    if (index >= 0) counts[index] += 1;
  }

  const scaleX = image.width / source.width;
  const scaleY = image.height / source.height;
  const layers: TraceLayer[] = [];
  const order = palette
    .map((_, index) => index)
    .filter((index) => counts[index] > 0)
    .sort((a, b) => {
      const darkA = lumaOf(palette[a]) <= OUTLINE_LUMA ? 1 : 0;
      const darkB = lumaOf(palette[b]) <= OUTLINE_LUMA ? 1 : 0;
      if (darkA !== darkB) return darkA - darkB;
      return counts[b] - counts[a];
    });

  for (let layer = 0; layer < order.length; layer += 1) {
    const index = order[layer];
    const mask = new Uint8Array(source.width * source.height);
    for (let i = 0; i < labels.length; i += 1) {
      if (labels[i] === index) mask[i] = 1;
    }
    const isOutline = lumaOf(palette[index]) <= OUTLINE_LUMA;
    const prepared = !isOutline
      ? dilateIntoLabeled(mask, labels, source.width, source.height, 1)
      : majoritySmooth(mask, source.width, source.height, 1);
    let loops = stitchLoops(prepared, source.width, source.height).filter(
      (loop) => loop.length >= 3 && loopArea(loop) >= 0.5,
    );
    if (!isOutline) {
      const outers = loops.filter((loop) => signedLoopArea(loop) > 0);
      if (outers.length > 0) loops = outers;
    }
    if (loops.length === 0) continue;
    const d = loops.map((loop) => loopToFittedPath(loop, scaleX, scaleY, smoothPasses, epsilon)).join(" ");
    layers.push({ fill: rgbaToHex(palette[index]), d, pixels: counts[index] });
  }
  return layers;
}
