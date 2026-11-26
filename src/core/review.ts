import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { syncInstances } from "./components.js";
import { requireFrame } from "./document.js";
import { prepareFrameForExport } from "./export-prepare.js";
import { assertWritableFiles } from "./export-write.js";
import { loadDocumentFile, resolveDocumentPath } from "./io.js";
import { exportFramePngResult, rasterizeSvg } from "./png.js";
import { exportWarnings } from "./text-warnings.js";
import { escapeXml } from "./xml.js";
import type { DesignWarning } from "./types.js";

/** Typical small displays: game list tiles and video sidebars sit around 160–320px wide. */
export const DEFAULT_REVIEW_SIZES = ["640w", "320w", "160w"];

export interface ReviewOptions {
  frameId?: string;
  sizes?: string[];
  /** Add a grayscale copy at the middle size to check value contrast. Default true. */
  grayscale?: boolean;
  assetRoots?: string[];
  outPath?: string;
  overwrite?: boolean;
}

export interface ReviewResult {
  png: Buffer;
  width: number;
  height: number;
  frameId: string;
  items: Array<{ label: string; width: number; height: number }>;
  warnings: DesignWarning[];
  outPath?: string;
}

const PAD = 24;
const GAP = 24;
const LABEL = 22;

/**
 * One PNG with the frame rendered at several small sizes side by side (plus a grayscale copy),
 * on a neutral dark backdrop, so the agent can judge readability at thumbnail scale in one look.
 */
export async function exportReviewOp(filePath: string, options: ReviewOptions = {}): Promise<ReviewResult> {
  const resolved = resolveDocumentPath(filePath);
  const doc = syncInstances(await loadDocumentFile(resolved));
  const source = requireFrame(doc, options.frameId);
  const { frame, fontFiles } = await prepareFrameForExport(source, resolved, options.assetRoots);
  const sizes = options.sizes?.length ? options.sizes : DEFAULT_REVIEW_SIZES;
  const renders = sizes.map((size) => {
    const result = exportFramePngResult(frame, { size, fontFiles });
    return { label: `${result.size.spec} · ${result.size.width}×${result.size.height}`, png: result.png, ...result.size, gray: false };
  });
  if (options.grayscale !== false && renders.length > 0) {
    const middle = renders[Math.floor(renders.length / 2)];
    renders.push({ ...middle, label: `${middle.spec} gray`, gray: true });
  }
  const tallest = Math.max(...renders.map((item) => item.height));
  let x = PAD;
  const parts: string[] = [];
  for (const item of renders) {
    const y = PAD + LABEL + (tallest - item.height);
    const href = `data:image/png;base64,${item.png.toString("base64")}`;
    const filter = item.gray ? ` filter="url(#gray)"` : "";
    parts.push(
      `<text x="${x}" y="${PAD + 14}" font-family="sans-serif" font-size="13" fill="#d8d8d8">${escapeXml(item.label)}</text>`,
      `<image href="${href}" x="${x}" y="${y}" width="${item.width}" height="${item.height}"${filter}/>`,
      `<rect x="${x - 0.5}" y="${y - 0.5}" width="${item.width + 1}" height="${item.height + 1}" fill="none" stroke="#555555"/>`,
    );
    x += item.width + GAP;
  }
  const width = Math.max(1, Math.round(x - GAP + PAD));
  const height = Math.round(PAD * 2 + LABEL + tallest);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><defs><filter id="gray" color-interpolation-filters="sRGB"><feColorMatrix type="saturate" values="0"/></filter></defs><rect width="${width}" height="${height}" fill="#2b2b2b"/>${parts.join("")}</svg>`;
  const png = rasterizeSvg(svg, 1);
  let outPath: string | undefined;
  if (options.outPath) {
    outPath = resolveDocumentPath(options.outPath);
    await assertWritableFiles([outPath], options.overwrite !== false);
    await mkdir(path.dirname(outPath), { recursive: true });
    await writeFile(outPath, png);
  }
  return {
    png,
    width,
    height,
    frameId: source.id,
    items: renders.map((item) => ({ label: item.label, width: item.width, height: item.height })),
    warnings: exportWarnings(frame, fontFiles),
    outPath,
  };
}
