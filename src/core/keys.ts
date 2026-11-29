import type { NodeType } from "./types.js";

const NODE_TYPES: NodeType[] = ["rect", "ellipse", "line", "path", "text", "image", "group"];

const BASE_ADD_KEYS = [
  "type",
  "parentId",
  "name",
  "x",
  "y",
  "width",
  "height",
  "rotation",
  "scaleX",
  "scaleY",
  "opacity",
  "visible",
  "locked",
  "fill",
  "stroke",
  "strokeWidth",
  "strokeAlign",
  "strokeLineJoin",
  "strokeLineCap",
  "effects",
  "pivotX",
  "pivotY",
  "seam",
  "role",
  "blendMode",
  "adjust",
  "use",
] as const;

const TYPE_ADD_KEYS: Record<NodeType, readonly string[]> = {
  rect: [...BASE_ADD_KEYS, "cornerRadius"],
  ellipse: [...BASE_ADD_KEYS],
  line: [...BASE_ADD_KEYS, "x1", "y1", "x2", "y2"],
  path: [...BASE_ADD_KEYS, "d", "shape", "widthProfile"],
  text: [
    ...BASE_ADD_KEYS,
    "content",
    "fontFamily",
    "fontSize",
    "fontWeight",
    "textAlign",
    "letterSpacing",
    "lineHeight",
    "textPath",
  ],
  image: [...BASE_ADD_KEYS, "src", "fit", "cornerRadius"],
  group: [...BASE_ADD_KEYS, "outline", "clip", "mask", "component", "instanceOf", "overrides", "children"],
};

const PATCH_OMIT = new Set(["type", "parentId", "children", "id"]);

const TYPE_PATCH_KEYS: Record<NodeType, readonly string[]> = {
  rect: TYPE_ADD_KEYS.rect.filter((key) => !PATCH_OMIT.has(key)),
  ellipse: TYPE_ADD_KEYS.ellipse.filter((key) => !PATCH_OMIT.has(key)),
  line: TYPE_ADD_KEYS.line.filter((key) => !PATCH_OMIT.has(key)),
  path: TYPE_ADD_KEYS.path.filter((key) => !PATCH_OMIT.has(key)),
  text: TYPE_ADD_KEYS.text.filter((key) => !PATCH_OMIT.has(key)),
  image: TYPE_ADD_KEYS.image.filter((key) => !PATCH_OMIT.has(key)),
  group: TYPE_ADD_KEYS.group.filter((key) => !PATCH_OMIT.has(key)),
};

const LINEAR_PAINT_KEYS = ["type", "angle", "x1", "y1", "x2", "y2", "stops"] as const;
const RADIAL_PAINT_KEYS = ["type", "cx", "cy", "r", "fx", "fy", "stops"] as const;
const PATTERN_PAINT_KEYS = ["type", "kind", "color", "background", "size", "weight", "angle"] as const;
const NOISE_PAINT_KEYS = ["type", "color", "amount", "scale", "seed"] as const;
const STOP_KEYS = ["offset", "color"] as const;
const EFFECT_KEYS = ["type", "x", "y", "blur", "spread", "color", "opacity", "width", "join"] as const;
const OUTLINE_KEYS = ["stroke", "strokeWidth", "strokeLineJoin", "detail", "detailWidth"] as const;
const FRAME_PATCH_KEYS = ["name", "x", "y", "width", "height", "fill", "adjust", "vignette"] as const;
const USE_KEYS = ["fill", "stroke", "outline", "glow"] as const;
export const STYLE_KINDS =["colors", "outlines", "glows"] as const;
const OUTLINE_TOKEN_KEYS = ["width", "color"] as const;
const GLOW_TOKEN_KEYS = ["color", "blur", "spread", "opacity"] as const;

const SUGGEST_EXTRA = [
  "color",
  "fill",
  "stroke",
  "width",
  "height",
  "opacity",
  "rotation",
  "children",
  "outline",
  "effects",
  "clip",
  "seam",
  "role",
];

export function editDistance(a: string, b: string): number {
  const left = a.toLowerCase();
  const right = b.toLowerCase();
  const rows = left.length + 1;
  const cols = right.length + 1;
  const dp: number[][] = Array.from({ length: rows }, (_, i) => {
    const row = new Array<number>(cols);
    row[0] = i;
    return row;
  });
  for (let j = 0; j < cols; j += 1) dp[0][j] = j;
  for (let i = 1; i < rows; i += 1) {
    for (let j = 1; j < cols; j += 1) {
      const cost = left[i - 1] === right[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[rows - 1][cols - 1];
}

const KEY_ALIASES = new Map([
  ["scales", "sizes"],
  ["scale", "size"],
]);

export function suggestKey(unknown: string, allowed: readonly string[]): string | undefined {
  const alias = KEY_ALIASES.get(unknown);
  if (alias && allowed.includes(alias)) return alias;
  const corpus = [...new Set([...allowed, ...SUGGEST_EXTRA])];
  let best: string | undefined;
  let bestDistance = Infinity;
  for (const key of corpus) {
    const distance = editDistance(unknown, key);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = key;
    }
  }
  if (!best) return undefined;
  const maxDistance = Math.min(3, Math.max(1, Math.floor(best.length / 3)));
  return bestDistance <= maxDistance ? best : undefined;
}

export function unknownKeyError(key: string, allowed: readonly string[], where: string): Error {
  const suggestion = suggestKey(key, allowed);
  const suffix = suggestion ? ` Did you mean "${suggestion}"?` : "";
  return new Error(`Unknown key "${key}" on ${where}.${suffix}`);
}

export function unknownKeysMessage(keys: readonly string[], allowed: readonly string[], where: string): string {
  return keys.map((key) => unknownKeyError(key, allowed, where).message).join(" ");
}

export function assertKnownKeys(
  value: Record<string, unknown>,
  allowed: readonly string[],
  where: string,
): void {
  const allowedSet = new Set(allowed);
  for (const key of Object.keys(value)) {
    if (value[key] === undefined) continue;
    if (!allowedSet.has(key)) throw unknownKeyError(key, allowed, where);
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function assertPaintKeys(value: unknown, where: string): void {
  if (value === null || typeof value === "string" || value === undefined) return;
  if (!isPlainObject(value)) throw new Error(`${where} must be a hex color, gradient, or null`);
  const keys =
    value.type === "radial"
      ? RADIAL_PAINT_KEYS
      : value.type === "pattern"
        ? PATTERN_PAINT_KEYS
        : value.type === "noise"
          ? NOISE_PAINT_KEYS
          : LINEAR_PAINT_KEYS;
  assertKnownKeys(value, keys, where);
  if (Array.isArray(value.stops)) {
    value.stops.forEach((stop, index) => {
      if (isPlainObject(stop)) assertKnownKeys(stop, STOP_KEYS, `${where}.stops.${index}`);
    });
  }
}

export function assertEffectKeys(value: unknown, where: string): void {
  if (!isPlainObject(value)) throw new Error(`${where} must be an effect object`);
  assertKnownKeys(value, EFFECT_KEYS, where);
}

export function assertOutlineKeys(value: unknown, where: string): void {
  if (value === null || value === undefined) return;
  if (!isPlainObject(value)) throw new Error(`${where} must be an outline object or null`);
  assertKnownKeys(value, OUTLINE_KEYS, where);
  assertPaintKeys(value.stroke, `${where}.stroke`);
}

function assertStyleKeys(value: Record<string, unknown>, where: string): void {
  if ("fill" in value) assertPaintKeys(value.fill, `${where}.fill`);
  if ("stroke" in value) assertPaintKeys(value.stroke, `${where}.stroke`);
  if ("outline" in value) assertOutlineKeys(value.outline, `${where}.outline`);
  if (Array.isArray(value.effects)) {
    value.effects.forEach((effect, index) => assertEffectKeys(effect, `${where}.effects.${index}`));
  }
  if (value.use !== undefined && value.use !== null) {
    if (!isPlainObject(value.use)) throw new Error(`${where}.use must be an object of token names or null`);
    assertKnownKeys(value.use, USE_KEYS, `${where}.use`);
    for (const [key, name] of Object.entries(value.use)) {
      if (name !== null && name !== undefined && typeof name !== "string") {
        throw new Error(`${where}.use.${key} must be a token name or null`);
      }
    }
  }
}

/** set_style input: known kinds, and known fields on outline and glow tokens. */
export function assertStylePatchKeys(patch: Record<string, unknown>): void {
  assertKnownKeys(patch, STYLE_KINDS, "style");
  for (const kind of STYLE_KINDS) {
    const tokens = patch[kind];
    if (tokens === undefined) continue;
    if (!isPlainObject(tokens)) throw new Error(`style.${kind} must be an object keyed by token name`);
    if (kind === "colors") continue;
    for (const [name, token] of Object.entries(tokens)) {
      if (token === null) continue;
      if (!isPlainObject(token)) throw new Error(`style.${kind}.${name} must be an object or null`);
      assertKnownKeys(token, kind === "outlines" ? OUTLINE_TOKEN_KEYS : GLOW_TOKEN_KEYS, `style.${kind}.${name}`);
    }
  }
}

export function isNodeType(value: unknown): value is NodeType {
  return typeof value === "string" && (NODE_TYPES as string[]).includes(value);
}

export function addKeysFor(type: NodeType): readonly string[] {
  return TYPE_ADD_KEYS[type];
}

export function patchKeysFor(type: NodeType): readonly string[] {
  return TYPE_PATCH_KEYS[type];
}

export function assertAddNodeKeys(input: Record<string, unknown>, where = "node"): void {
  const type = input.type;
  if (!isNodeType(type)) {
    const suggestion = typeof type === "string" ? suggestKey(type, NODE_TYPES) : undefined;
    const suffix = suggestion ? ` Did you mean "${suggestion}"?` : "";
    throw new Error(`Unknown node type "${String(type)}".${suffix}`);
  }
  assertKnownKeys(input, TYPE_ADD_KEYS[type], `${where} (${type})`);
  assertStyleKeys(input, where);
  if (type === "group" && Array.isArray(input.children)) {
    input.children.forEach((child, index) => {
      if (isPlainObject(child)) assertAddNodeKeys(child, `${where}.children.${index}`);
    });
  }
}

export function assertPatchKeys(type: NodeType, patch: Record<string, unknown>): void {
  assertKnownKeys(patch, TYPE_PATCH_KEYS[type], `${type} patch`);
  assertStyleKeys(patch, `${type} patch`);
}

export function assertFramePatchKeys(patch: Record<string, unknown>): void {
  assertKnownKeys(patch, FRAME_PATCH_KEYS, "frame patch");
  if ("fill" in patch && patch.fill !== null && patch.fill !== undefined && typeof patch.fill !== "string") {
    throw new Error("frame patch.fill must be a hex color or null");
  }
}

export { FRAME_PATCH_KEYS };
