import type { ColorStop, LinearGradient, NoisePaint, Paint, PatternPaint, RadialGradient } from "./types.js";

export function isPatternPaint(paint: Paint): paint is PatternPaint {
  return typeof paint === "object" && paint !== null && paint.type === "pattern";
}

export function isNoisePaint(paint: Paint): paint is NoisePaint {
  return typeof paint === "object" && paint !== null && paint.type === "noise";
}

/** One representative color (for contrast checks and fallbacks). */
export function paintBaseColor(paint: Paint): string | null {
  if (paint === null || paint === undefined) return null;
  if (typeof paint === "string") return paint;
  if (paint.type === "pattern" || paint.type === "noise") return paint.color;
  return paint.stops[0]?.color ?? null;
}

export function isGradient(paint: Paint): paint is LinearGradient | RadialGradient {
  return typeof paint === "object" && paint !== null && (paint.type === "linear" || paint.type === "radial");
}

export function isLinearGradient(paint: Paint): paint is LinearGradient {
  return typeof paint === "object" && paint !== null && paint.type === "linear";
}

export function isRadialGradient(paint: Paint): paint is RadialGradient {
  return typeof paint === "object" && paint !== null && paint.type === "radial";
}

export function isSolidPaint(paint: Paint): paint is string {
  return typeof paint === "string";
}

export function solidColorOf(paint: Paint): string | null {
  return typeof paint === "string" ? paint : null;
}

export function hasPaint(paint: Paint): paint is Exclude<Paint, null> {
  if (paint === null || paint === undefined) return false;
  if (typeof paint === "string") return paint.length > 0;
  if (paint.type === "pattern" || paint.type === "noise") return true;
  return paint.stops.length >= 2;
}

export function linearGradientCoords(gradient: LinearGradient): {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
} {
  if (
    gradient.x1 !== undefined &&
    gradient.y1 !== undefined &&
    gradient.x2 !== undefined &&
    gradient.y2 !== undefined
  ) {
    return { x1: gradient.x1, y1: gradient.y1, x2: gradient.x2, y2: gradient.y2 };
  }
  const angle = gradient.angle ?? 0;
  const rad = (angle * Math.PI) / 180;
  const x = Math.cos(rad);
  const y = Math.sin(rad);
  return {
    x1: 0.5 - x / 2,
    y1: 0.5 - y / 2,
    x2: 0.5 + x / 2,
    y2: 0.5 + y / 2,
  };
}

export function normalizeStops(stops: ColorStop[]): ColorStop[] {
  return stops
    .map((stop) => ({
      offset: Math.max(0, Math.min(1, stop.offset)),
      color: stop.color,
    }))
    .sort((a, b) => a.offset - b.offset);
}
