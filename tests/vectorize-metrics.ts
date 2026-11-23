import { PNG } from "pngjs";

const DARK_LUMA = 48;
const DARK_ALPHA = 128;

function luma(r: number, g: number, b: number): number {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function isDark(
  data: Buffer | Uint8Array,
  width: number,
  x: number,
  y: number,
  minAlpha = DARK_ALPHA,
): boolean {
  const i = (y * width + x) * 4;
  return data[i + 3] >= minAlpha && luma(data[i], data[i + 1], data[i + 2]) <= DARK_LUMA;
}

function collectRuns(
  data: Buffer | Uint8Array,
  width: number,
  height: number,
  vertical: boolean,
  positions: number[],
  minRun: number,
  maxRun: number,
  minAlpha: number,
): number[] {
  const runs: number[] = [];
  const major = vertical ? height : width;
  for (const pos of positions) {
    let run = 0;
    for (let k = 0; k <= major; k += 1) {
      const dark =
        k < major &&
        (vertical ? isDark(data, width, pos, k, minAlpha) : isDark(data, width, k, pos, minAlpha));
      if (dark) run += 1;
      else {
        if (run >= minRun && run <= maxRun) runs.push(run);
        run = 0;
      }
    }
  }
  return runs;
}

/** Mean solid-dark run width along several scanlines (stroke-like runs only). */
export function meanOutlineWidth(png: Buffer): { mean: number; samples: number } {
  const img = PNG.sync.read(png);
  const { width, height, data } = img;
  const maxRun = Math.min(80, Math.round(Math.min(width, height) * 0.22));
  const minRun = 3;
  const minAlpha = 200;
  const ys = [0.22, 0.32, 0.42, 0.5, 0.58, 0.68, 0.78].map((t) => Math.min(height - 1, Math.floor(t * height)));
  const xs = [0.22, 0.32, 0.42, 0.5, 0.58, 0.68, 0.78].map((t) => Math.min(width - 1, Math.floor(t * width)));
  const runs = [
    ...collectRuns(data, width, height, false, ys, minRun, maxRun, minAlpha),
    ...collectRuns(data, width, height, true, xs, minRun, maxRun, minAlpha),
  ];
  if (runs.length === 0) return { mean: 0, samples: 0 };
  return { mean: runs.reduce((sum, item) => sum + item, 0) / runs.length, samples: runs.length };
}

function isBoundary(
  dark: Uint8Array,
  width: number,
  height: number,
  x: number,
  y: number,
): boolean {
  if (!dark[y * width + x]) return false;
  if (x === 0 || y === 0 || x === width - 1 || y === height - 1) return true;
  return (
    !dark[y * width + x - 1] ||
    !dark[y * width + x + 1] ||
    !dark[(y - 1) * width + x] ||
    !dark[(y + 1) * width + x]
  );
}

/**
 * Mean distance of dark-region boundary pixels from the local principal axis.
 * Pixel-stair / notched outlines score higher than smooth strokes.
 */
export function edgeRoughness(png: Buffer): number {
  const img = PNG.sync.read(png);
  const { width, height, data } = img;
  const dark = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (isDark(data, width, x, y)) dark[y * width + x] = 1;
    }
  }
  const boundary: Array<{ x: number; y: number }> = [];
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      if (isBoundary(dark, width, height, x, y)) boundary.push({ x, y });
    }
  }
  if (boundary.length < 24) return 0;
  const lookup = new Set(boundary.map((p) => p.y * width + p.x));
  const radius = 4;
  let sum = 0;
  let count = 0;
  for (const point of boundary) {
    const pts: Array<{ x: number; y: number }> = [];
    for (let dy = -radius; dy <= radius; dy += 1) {
      for (let dx = -radius; dx <= radius; dx += 1) {
        const nx = point.x + dx;
        const ny = point.y + dy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        if (lookup.has(ny * width + nx)) pts.push({ x: nx, y: ny });
      }
    }
    if (pts.length < 6) continue;
    let mx = 0;
    let my = 0;
    for (const p of pts) {
      mx += p.x;
      my += p.y;
    }
    mx /= pts.length;
    my /= pts.length;
    let sxx = 0;
    let sxy = 0;
    let syy = 0;
    for (const p of pts) {
      const vx = p.x - mx;
      const vy = p.y - my;
      sxx += vx * vx;
      sxy += vx * vy;
      syy += vy * vy;
    }
    const angle = 0.5 * Math.atan2(2 * sxy, sxx - syy);
    const nx = -Math.sin(angle);
    const ny = Math.cos(angle);
    sum += Math.abs((point.x - mx) * nx + (point.y - my) * ny);
    count += 1;
  }
  return count === 0 ? 0 : sum / count;
}

export function contactSheet(rows: Array<{ orig: Buffer; vec: Buffer }>, thumb = 160): Buffer {
  const sheet = new PNG({ width: thumb * 2, height: thumb * rows.length, colorType: 6 });
  sheet.data.fill(0);
  rows.forEach((row, index) => {
    blitThumb(PNG.sync.read(row.orig), sheet, 0, index * thumb, thumb);
    blitThumb(PNG.sync.read(row.vec), sheet, thumb, index * thumb, thumb);
  });
  return PNG.sync.write(sheet);
}

function blitThumb(
  src: PNG,
  dst: PNG,
  dx: number,
  dy: number,
  thumb: number,
): void {
  for (let y = 0; y < thumb; y += 1) {
    const sy = Math.min(src.height - 1, Math.floor((y * src.height) / thumb));
    for (let x = 0; x < thumb; x += 1) {
      const sx = Math.min(src.width - 1, Math.floor((x * src.width) / thumb));
      const si = (sy * src.width + sx) * 4;
      const di = ((dy + y) * dst.width + (dx + x)) * 4;
      dst.data[di] = src.data[si];
      dst.data[di + 1] = src.data[si + 1];
      dst.data[di + 2] = src.data[si + 2];
      dst.data[di + 3] = src.data[si + 3];
    }
  }
}
