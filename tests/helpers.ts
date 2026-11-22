import { execFile } from "node:child_process";
import { mkdtemp, mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { PNG } from "pngjs";
import pixelmatch from "pixelmatch";
import { DEFAULTS } from "../src/constants.js";

const execFileAsync = promisify(execFile);
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const CLI = path.join(ROOT, "src/cli/index.ts");
export const MCP = path.join(ROOT, "src/mcp/index.ts");

export async function tempDir(prefix = "local-design-"): Promise<string> {
  return mkdtemp(path.join(os.tmpdir(), prefix));
}

export async function tempFile(name: string): Promise<string> {
  const dir = await tempDir();
  await mkdir(dir, { recursive: true });
  return path.join(dir, name);
}

export async function runCli(args: string[], cwd = ROOT): Promise<{ stdout: string; stderr: string }> {
  return execFileAsync("npx", ["tsx", CLI, ...args], { cwd, encoding: "utf8" });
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

export const TINY_RED_PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

export function diffPng(a: Buffer, b: Buffer): { mismatch: number; ratio: number; width: number; height: number } {
  const imgA = PNG.sync.read(a);
  const imgB = PNG.sync.read(b);
  if (imgA.width !== imgB.width || imgA.height !== imgB.height) {
    throw new Error(`size mismatch ${imgA.width}x${imgA.height} vs ${imgB.width}x${imgB.height}`);
  }
  const diff = new PNG({ width: imgA.width, height: imgA.height });
  const mismatch = pixelmatch(imgA.data, imgB.data, diff.data, imgA.width, imgA.height, {
    threshold: DEFAULTS.pixelMatchTolerance,
  });
  return {
    mismatch,
    ratio: mismatch / (imgA.width * imgA.height),
    width: imgA.width,
    height: imgA.height,
  };
}
