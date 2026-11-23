import { DEFAULTS } from "../constants.js";

const NODE_DEFAULTS: Record<string, unknown> = {
  rotation: DEFAULTS.rotation,
  scaleX: DEFAULTS.scaleX,
  scaleY: DEFAULTS.scaleY,
  opacity: DEFAULTS.opacity,
  visible: true,
  locked: false,
  strokeAlign: DEFAULTS.strokeAlign,
  strokeLineJoin: DEFAULTS.strokeLineJoin,
  strokeLineCap: DEFAULTS.strokeLineCap,
  effects: [],
  clip: false,
  outline: null,
  seam: true,
  role: "shape",
  blendMode: "normal",
};

const EFFECT_DEFAULTS: Record<string, unknown> = {
  spread: 0,
  opacity: 1,
};

function roundNumber(value: number): number {
  if (!Number.isFinite(value)) return value;
  const rounded = Math.round(value * 100) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function valuesEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, index) => valuesEqual(item, b[index]));
  }
  return false;
}

function isNodeLike(value: Record<string, unknown>): boolean {
  return typeof value.type === "string" && typeof value.id === "string";
}

function isEffectLike(value: Record<string, unknown>): boolean {
  return typeof value.type === "string" && ("blur" in value || "color" in value);
}

function omitDefault(key: string, value: unknown, defaults: Record<string, unknown>): boolean {
  if (!(key in defaults)) return false;
  return valuesEqual(value, defaults[key]);
}

export function compactValue(value: unknown): unknown {
  if (typeof value === "number") return roundNumber(value);
  if (Array.isArray(value)) return value.map(compactValue);
  if (!value || typeof value !== "object") return value;
  const input = value as Record<string, unknown>;
  const defaults = isNodeLike(input) ? NODE_DEFAULTS : isEffectLike(input) ? EFFECT_DEFAULTS : {};
  const hasChildren = Array.isArray(input.children);
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(input)) {
    if (entry === undefined) continue;
    if (key === "childIds" && hasChildren) continue;
    if (key === "childCount") continue;
    if (omitDefault(key, entry, defaults)) continue;
    out[key] = compactValue(entry);
  }
  return out;
}

export function toMcpJson(value: unknown): string {
  return JSON.stringify(compactValue(value));
}
