import { execFile } from "node:child_process";
import http from "node:http";
import { mkdtemp, mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { PNG } from "pngjs";
import pixelmatch from "pixelmatch";
import { cliErrorLine, runCli as runCliCommand } from "../src/cli/run.js";
import { API_TOKEN_HEADER, DEFAULTS } from "../src/constants.js";
import { createLocalApp, createServerToken, type LocalServerConfig } from "../src/server/app.js";

const execFileAsync = promisify(execFile);
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const CLI = path.join(ROOT, "src/cli/index.ts");
export const MCP = path.join(ROOT, "src/mcp/index.ts");
const TSX_CLI = path.join(ROOT, "node_modules/tsx/dist/cli.mjs");

export async function tempDir(prefix = "local-design-"): Promise<string> {
  return mkdtemp(path.join(os.tmpdir(), prefix));
}

export async function tempFile(name: string): Promise<string> {
  const dir = await tempDir();
  await mkdir(dir, { recursive: true });
  return path.join(dir, name);
}

/** Runs the CLI in this process. On failure, rejects with the stderr line the real CLI prints. */
export async function runCli(args: string[]): Promise<{ stdout: string; stderr: string }> {
  try {
    return { stdout: await runCliCommand(args), stderr: "" };
  } catch (error) {
    throw Object.assign(error instanceof Error ? error : new Error(String(error)), { stderr: cliErrorLine(error) });
  }
}

/** Runs src/cli/index.ts in a child process. */
export async function runCliProcess(args: string[], env = process.env): Promise<{ stdout: string; stderr: string }> {
  return execFileAsync(process.execPath, [TSX_CLI, CLI, ...args], { cwd: ROOT, encoding: "utf8", env });
}

export function readPngSize(buffer: Buffer): { width: number; height: number } {
  const png = PNG.sync.read(buffer);
  return { width: png.width, height: png.height };
}

export function pngPixel(
  buffer: Buffer,
  x: number,
  y: number,
): { r: number; g: number; b: number; a: number } {
  const png = PNG.sync.read(buffer);
  if (x < 0 || y < 0 || x >= png.width || y >= png.height) {
    throw new Error(`pixel out of range ${x},${y} in ${png.width}x${png.height}`);
  }
  const idx = (png.width * y + x) * 4;
  return { r: png.data[idx], g: png.data[idx + 1], b: png.data[idx + 2], a: png.data[idx + 3] };
}

/** Rows of dark pixels grouped into bands (one per drawn line), each with its left and right ink edge. */
export function pngDarkBands(png: Buffer): Array<{ top: number; bottom: number; left: number; right: number }> {
  const { data, width, height } = PNG.sync.read(png);
  const bands: Array<{ top: number; bottom: number; left: number; right: number }> = [];
  let open: (typeof bands)[number] | null = null;
  for (let y = 0; y < height; y += 1) {
    let left = Infinity;
    let right = -Infinity;
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      if (data[i + 3] > 128 && data[i] + data[i + 1] + data[i + 2] < 3 * 128) {
        left = Math.min(left, x);
        right = Math.max(right, x + 1);
      }
    }
    if (right < 0) {
      open = null;
      continue;
    }
    if (!open) {
      open = { top: y, bottom: y + 1, left, right };
      bands.push(open);
    } else {
      open.bottom = y + 1;
      open.left = Math.min(open.left, left);
      open.right = Math.max(open.right, right);
    }
  }
  return bands;
}

export const TINY_RED_PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
export const TINY_RED_PNG_BYTES = Buffer.from(TINY_RED_PNG.split(",")[1], "base64");

export function rgbaPng(
  width: number,
  height: number,
  paint: (x: number, y: number) => [number, number, number, number],
): Buffer {
  const png = new PNG({ width, height });
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (png.width * y + x) << 2;
      const [r, g, b, a] = paint(x, y);
      png.data[i] = r;
      png.data[i + 1] = g;
      png.data[i + 2] = b;
      png.data[i + 3] = a;
    }
  }
  return PNG.sync.write(png);
}

export function pngDataUrl(bytes: Buffer): string {
  return `data:image/png;base64,${bytes.toString("base64")}`;
}

/** 48×48 flat-color icon: red and blue squares, yellow bar, transparent background. */
export function flatIconPng(): Buffer {
  return rgbaPng(48, 48, (x, y) => {
    if (x >= 4 && x < 20 && y >= 4 && y < 20) return [224, 49, 49, 255];
    if (x >= 24 && x < 40 && y >= 4 && y < 20) return [25, 113, 194, 255];
    if (x >= 8 && x < 36 && y >= 26 && y < 38) return [240, 192, 48, 255];
    return [0, 0, 0, 0];
  });
}

export function checkerboardPng(size: number): Buffer {
  return rgbaPng(size, size, (x, y) => ((x + y) % 2 === 0 ? [0, 0, 0, 255] : [255, 255, 255, 255]));
}

/** Isolated squares that stay separate after 1px underlap, used to trip the size guard. */
export function isolatedSquaresPng(grid = 28, cell = 5, dot = 1): Buffer {
  const size = grid * cell;
  return rgbaPng(size, size, (x, y) => {
    const lx = x % cell;
    const ly = y % cell;
    const inset = Math.floor((cell - dot) / 2);
    if (lx >= inset && lx < inset + dot && ly >= inset && ly < inset + dot) return [16, 16, 16, 255];
    return [0, 0, 0, 0];
  });
}

/** Grid of solid black/white squares. Each tile is large enough to survive speckle cleanup. */
export function tiledCheckerPng(tiles: number, tileSize: number): Buffer {
  const size = tiles * tileSize;
  return rgbaPng(size, size, (x, y) => {
    const tx = Math.floor(x / tileSize);
    const ty = Math.floor(y / tileSize);
    return (tx + ty) % 2 === 0 ? [0, 0, 0, 255] : [255, 255, 255, 255];
  });
}

const STRIPE_COLORS: Array<[number, number, number]> = [
  [224, 49, 49],
  [47, 158, 68],
  [25, 113, 194],
  [245, 159, 0],
  [174, 62, 201],
  [12, 133, 153],
  [73, 80, 87],
  [253, 126, 20],
];

/** Distinct vertical color stripes for palette-size tests. */
export function stripePng(stripes: number, width = 64, height = 16): Buffer {
  const count = Math.max(1, Math.min(stripes, STRIPE_COLORS.length));
  return rgbaPng(width, height, (x) => {
    const index = Math.min(count - 1, Math.floor((x * count) / width));
    const [r, g, b] = STRIPE_COLORS[index];
    return [r, g, b, 255];
  });
}

export async function listenApi(
  workspaceRoot: string,
  options?: Pick<LocalServerConfig, "dialogRunner" | "dialogSupport" | "recentPath">,
): Promise<{
  url: string;
  token: string;
  port: number;
  config: LocalServerConfig;
  close: () => Promise<void>;
}> {
  const config: LocalServerConfig = {
    token: createServerToken(),
    workspaceRoot,
    host: "127.0.0.1",
    port: 0,
    recentPath: path.join(workspaceRoot, ".test-recent.json"),
    ...options,
  };
  const app = createLocalApp(config);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("no port");
  config.port = address.port;
  return {
    url: `http://127.0.0.1:${address.port}`,
    token: config.token,
    port: address.port,
    config,
    close: () =>
      new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve()))),
  };
}

export function apiFetch(url: string, token: string | null, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  if (token) headers.set(API_TOKEN_HEADER, token);
  return fetch(url, { ...init, headers });
}

export function rawRequest(options: {
  port: number;
  path: string;
  method?: string;
  headers?: http.OutgoingHttpHeaders;
  body?: string;
}): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port: options.port,
        path: options.path,
        method: options.method ?? "GET",
        headers: options.headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk) => chunks.push(chunk as Buffer));
        res.on("end", () => {
          resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString("utf8") });
        });
      },
    );
    req.on("error", reject);
    if (options.body) req.write(options.body);
    req.end();
  });
}

export function diffPng(
  a: Buffer,
  b: Buffer,
  threshold: number = DEFAULTS.pixelMatchTolerance,
): { mismatch: number; ratio: number; width: number; height: number } {
  const imgA = PNG.sync.read(a);
  const imgB = PNG.sync.read(b);
  if (imgA.width !== imgB.width || imgA.height !== imgB.height) {
    throw new Error(`size mismatch ${imgA.width}x${imgA.height} vs ${imgB.width}x${imgB.height}`);
  }
  const diff = new PNG({ width: imgA.width, height: imgA.height });
  const mismatch = pixelmatch(imgA.data, imgB.data, diff.data, imgA.width, imgA.height, { threshold });
  return {
    mismatch,
    ratio: mismatch / (imgA.width * imgA.height),
    width: imgA.width,
    height: imgA.height,
  };
}
