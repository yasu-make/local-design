import {
  createNodeFromInput,
  findNodeLocation,
  replaceNode,
} from "./document.js";
import { parentIdOf, summarizeEdit, type EditResult } from "./edit-response.js";
import { createId } from "./ids.js";
import { loadDocumentFile, resolveDocumentPath, saveDocumentFile } from "./io.js";
import { loadImageRaster } from "./raster.js";
import { parseDocument } from "./schema.js";
import { normalizeTraceOptions, type TraceOptions } from "./trace-options.js";
import { traceRgbaImageVtracer } from "./vtracer.js";
import type { DesignDocument, DesignNode, GroupNode, ImageNode, ReturnMode } from "./types.js";

export const VECTORIZE_MAX_PATHS = 256;
export const VECTORIZE_MAX_SUBPATHS = 512;
export const VECTORIZE_MAX_PATH_CHARS = 80_000;

export type VectorizeOptions = TraceOptions & {
  assetRoots?: string[];
};

export class VectorizeSizeError extends Error {
  constructor(paths: number, subpaths: number, chars: number) {
    super(
      `Vectorized result is too large (${paths} paths, ${subpaths} subpaths, ${chars} characters of path data). Try fewer colors or lower detail.`,
    );
    this.name = "VectorizeSizeError";
  }
}

function scalePathData(d: string, scaleX: number, scaleY: number): string {
  if (scaleX === 1 && scaleY === 1) return d;
  let cmd = "M";
  let axis = 0;
  return d.replace(/,/g, " ").replace(/[MLHVCSQTAmlhvcsqta]|-?\d*\.?\d+(?:e[+-]?\d+)?/g, (token) => {
    if (/^[MLHVCSQTAmlhvcsqta]$/.test(token)) {
      cmd = token.toUpperCase();
      axis = 0;
      return token;
    }
    const value = Number(token);
    if (cmd === "H") return formatScaled(value * scaleX);
    if (cmd === "V") return formatScaled(value * scaleY);
    const scaled = axis % 2 === 0 ? value * scaleX : value * scaleY;
    axis += 1;
    return formatScaled(scaled);
  });
}

function formatScaled(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2).replace(/\.?0+$/, "");
}

function subpathCount(d: string): number {
  return (d.match(/[Mm]/g) ?? []).length;
}

export function vectorizeLayerStats(layers: Array<{ d: string }>): { paths: number; subpaths: number; chars: number } {
  const chars = layers.reduce((sum, layer) => sum + layer.d.length, 0);
  const subpaths = layers.reduce((sum, layer) => sum + subpathCount(layer.d), 0);
  return { paths: layers.length, subpaths, chars };
}

function assertSizeGuard(layers: Array<{ d: string }>): void {
  const { paths, subpaths, chars } = vectorizeLayerStats(layers);
  if (paths > VECTORIZE_MAX_PATHS || subpaths > VECTORIZE_MAX_SUBPATHS || chars > VECTORIZE_MAX_PATH_CHARS) {
    throw new VectorizeSizeError(paths, subpaths, chars);
  }
}

function copyImageTransform(image: ImageNode, name: string, children: DesignNode[]): GroupNode {
  return {
    id: createId("group"),
    name,
    type: "group",
    x: image.x,
    y: image.y,
    width: image.width,
    height: image.height,
    rotation: image.rotation,
    scaleX: image.scaleX,
    scaleY: image.scaleY,
    opacity: image.opacity,
    visible: image.visible,
    locked: image.locked,
    strokeAlign: image.strokeAlign,
    strokeLineJoin: image.strokeLineJoin,
    strokeLineCap: image.strokeLineCap,
    effects: structuredClone(image.effects ?? []),
    pivotX: image.pivotX,
    pivotY: image.pivotY,
    seam: image.seam,
    role: image.role,
    blendMode: image.blendMode,
    fill: null,
    stroke: null,
    strokeWidth: 0,
    outline: null,
    clip: false,
    children,
  };
}

function vectorizeImageInDocument(
  doc: DesignDocument,
  nodeId: string,
  layers: Array<{ fill: string; d: string }>,
  rasterSize: { width: number; height: number },
): { document: DesignDocument; group: GroupNode } {
  const location = findNodeLocation(doc, nodeId);
  if (!location) throw new Error(`Node not found: ${nodeId}`);
  if (location.node.type !== "image") throw new Error(`Node is not an image: ${nodeId}`);
  const image = location.node;
  assertSizeGuard(layers);
  const scaleX = rasterSize.width === 0 ? 1 : image.width / rasterSize.width;
  const scaleY = rasterSize.height === 0 ? 1 : image.height / rasterSize.height;
  const children = layers.map((layer) =>
    createNodeFromInput({
      type: "path",
      name: layer.fill,
      x: 0,
      y: 0,
      width: image.width,
      height: image.height,
      d: scalePathData(layer.d, scaleX, scaleY),
      fill: layer.fill,
      stroke: null,
    }),
  );
  const group = copyImageTransform(image, `${image.name} (vector)`, children);
  const { document } = replaceNode(doc, nodeId, group);
  return { document, group };
}

async function traceImageNode(filePath: string, nodeId: string, options: VectorizeOptions) {
  const resolved = resolveDocumentPath(filePath);
  const doc = await loadDocumentFile(resolved);
  const location = findNodeLocation(doc, nodeId);
  if (!location) throw new Error(`Node not found: ${nodeId}`);
  if (location.node.type !== "image") throw new Error(`Node is not an image: ${nodeId}`);
  normalizeTraceOptions(options);
  const raster = await loadImageRaster(location.node.src, resolved, options.assetRoots ?? []);
  const layers = traceRgbaImageVtracer(raster, options);
  return { resolved, doc, location, raster, layers, image: location.node };
}

export type VectorizePreview = {
  layers: Array<{ fill: string; d: string }>;
  stats: { paths: number; subpaths: number; chars: number };
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
};

export async function previewVectorizeOp(
  filePath: string,
  nodeId: string,
  options: VectorizeOptions = {},
): Promise<VectorizePreview> {
  const { layers, raster, image } = await traceImageNode(filePath, nodeId, options);
  const scaleX = raster.width === 0 ? 1 : image.width / raster.width;
  const scaleY = raster.height === 0 ? 1 : image.height / raster.height;
  const scaled = layers.map((layer) => ({
    fill: layer.fill,
    d: scalePathData(layer.d, scaleX, scaleY),
  }));
  return {
    layers: scaled,
    stats: vectorizeLayerStats(scaled),
    x: image.x,
    y: image.y,
    width: image.width,
    height: image.height,
    rotation: image.rotation,
  };
}

export async function prepareVectorize(
  filePath: string,
  nodeId: string,
  options: VectorizeOptions = {},
  returnMode: ReturnMode = "ids",
) {
  const { resolved, doc, location, raster, layers } = await traceImageNode(filePath, nodeId, options);
  const { document, group } = vectorizeImageInDocument(doc, nodeId, layers, raster);
  const result = summarizeEdit([group], parentIdOf(location.parent), [], returnMode);
  return { resolved, document: parseDocument(document), result };
}

export async function vectorizeImageOp(
  filePath: string,
  nodeId: string,
  options: VectorizeOptions = {},
  returnMode: ReturnMode = "ids",
): Promise<EditResult> {
  const { resolved, document, result } = await prepareVectorize(filePath, nodeId, options, returnMode);
  await saveDocumentFile(resolved, document);
  return result;
}
