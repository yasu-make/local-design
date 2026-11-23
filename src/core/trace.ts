import { DEFAULTS } from "../constants.js";
import type { RgbaImage } from "./raster.js";
import { traceRgbaImageVtracer } from "./vtracer.js";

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

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function normalizeTraceOptions(options: TraceOptions = {}): {
  colors: number;
  detail: number;
  smooth: number;
  removeBackground: boolean;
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
  };
}

export function traceRgbaImage(image: RgbaImage, options: TraceOptions = {}): TraceLayer[] {
  return traceRgbaImageVtracer(image, options);
}
