export const EXPORT_MIN_SCALE = 0.01;
export const EXPORT_MAX_SCALE = 16;
export const EXPORT_MIN_PX = 1;
export const EXPORT_MAX_PX = 8192;
export const DEFAULT_EXPORT_SIZE = "1x";
export const DEFAULT_EXPORT_SIZES = ["1x", "2x"] as const;
export const DEFAULT_EXPORT_SIZES_TEXT = "1x, 2x";

export type ExportSizeKind = "scale" | "width" | "height";

export interface ParsedExportSize {
  spec: string;
  kind: ExportSizeKind;
  value: number;
}

export interface ResolvedExportSize {
  spec: string;
  kind: ExportSizeKind;
  /** Uniform scale applied to both axes. */
  scale: number;
  width: number;
  height: number;
}

export class ExportSizeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ExportSizeError";
  }
}

export function formatExportNumber(n: number): string {
  if (Number.isInteger(n)) return String(n);
  return n.toFixed(12).replace(/\.?0+$/, "");
}

function invalidSize(raw: string): never {
  throw new ExportSizeError(`Invalid export size ${JSON.stringify(raw)}. Use 2x, 0.5x, 64w, or 128h.`);
}

export function parseExportSize(raw: string): ParsedExportSize {
  if (typeof raw !== "string") invalidSize(String(raw));
  const compact = raw.replace(/\s+/g, "").toLowerCase();
  if (!compact) invalidSize(raw);
  const match = /^(\d*\.?\d+)([xwh])$/.exec(compact);
  if (!match) invalidSize(raw);
  const digits = match[1];
  if (digits === "" || digits === ".") invalidSize(raw);
  const value = Number(digits);
  if (!Number.isFinite(value)) invalidSize(raw);
  const suffix = match[2] as "x" | "w" | "h";

  if (suffix === "x") {
    if (value < EXPORT_MIN_SCALE || value > EXPORT_MAX_SCALE) {
      throw new ExportSizeError(
        `Export scale ${formatExportNumber(value)} is outside ${EXPORT_MIN_SCALE}–${EXPORT_MAX_SCALE}.`,
      );
    }
    return { spec: `${formatExportNumber(value)}x`, kind: "scale", value };
  }

  if (!Number.isInteger(value)) {
    throw new ExportSizeError(`Invalid export size ${JSON.stringify(raw)}. Pixel sizes must be whole numbers.`);
  }
  if (value < EXPORT_MIN_PX || value > EXPORT_MAX_PX) {
    throw new ExportSizeError(
      `Export ${suffix === "w" ? "width" : "height"} ${value} is outside ${EXPORT_MIN_PX}–${EXPORT_MAX_PX}.`,
    );
  }
  return { spec: `${value}${suffix}`, kind: suffix === "w" ? "width" : "height", value };
}

export function parseExportSizeList(raw: string | string[] | undefined, fallback: string[]): ParsedExportSize[] {
  let parts: string[];
  if (raw === undefined) {
    parts = fallback;
  } else if (Array.isArray(raw)) {
    parts = raw;
  } else {
    parts = raw.split(",").map((part) => part.trim()).filter(Boolean);
  }
  if (parts.length === 0) {
    throw new ExportSizeError("Export sizes are empty. Use 2x, 0.5x, 64w, or 128h.");
  }
  return parts.map((part) => parseExportSize(part));
}

export function resolveExportSize(
  spec: string | ParsedExportSize,
  sourceWidth: number,
  sourceHeight: number,
): ResolvedExportSize {
  const parsed = typeof spec === "string" ? parseExportSize(spec) : spec;
  if (!(sourceWidth > 0) || !(sourceHeight > 0)) {
    throw new ExportSizeError("Cannot export a frame with zero width or height.");
  }

  let scale: number;
  if (parsed.kind === "scale") {
    scale = parsed.value;
  } else if (parsed.kind === "width") {
    scale = parsed.value / sourceWidth;
  } else {
    scale = parsed.value / sourceHeight;
  }

  const width = parsed.kind === "width" ? parsed.value : Math.max(1, Math.round(sourceWidth * scale));
  const height = parsed.kind === "height" ? parsed.value : Math.max(1, Math.round(sourceHeight * scale));
  if (width > EXPORT_MAX_PX || height > EXPORT_MAX_PX) {
    throw new ExportSizeError(`Export size ${width} x ${height} exceeds ${EXPORT_MAX_PX}px.`);
  }

  return { spec: parsed.spec, kind: parsed.kind, scale, width, height };
}

export function formatExportDimensions(size: ResolvedExportSize): string {
  return `${size.width} x ${size.height} px · ${formatExportNumber(size.scale)}x`;
}
