import { z } from "zod";
import { DEFAULTS } from "../constants.js";
import type { DesignDocument, DesignNode, Paint } from "./types.js";

export const HEX_COLOR = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
/**
 * Schemas with a registry id become one shared `definitions` entry (via `$ref`) in the MCP tools/list JSON.
 * They are the parts that repeat inside a tool's input; parsing is unchanged.
 */
const hexColor = z.string().regex(HEX_COLOR, "color must be #RGB, #RRGGBB, or #RRGGBBAA").meta({ id: "color" });

const TOKEN_NAME = /^[a-z][a-z0-9_-]{0,31}$/;
/** Valid by the pattern but also properties of plain objects or functions. */
const RESERVED_TOKEN_NAMES = new Set(["constructor", "prototype"]);
export const MAX_TOKENS = 256;

export function tokenNameIssue(name: string): string | null {
  if (!TOKEN_NAME.test(name)) return `token name "${name.slice(0, 40)}" must match ${TOKEN_NAME.source}`;
  if (RESERVED_TOKEN_NAMES.has(name)) return `token name "${name}" is reserved`;
  return null;
}

const tokenNameSchema = z.string().superRefine((name, ctx) => {
  const issue = tokenNameIssue(name);
  if (issue) ctx.addIssue({ code: "custom", message: issue });
});

/** Hex color or the name of a color token. */
const colorRefSchema = z.union([hexColor, tokenNameSchema], { error: "color must be a hex color or a color token name" });

export const outlineTokenSchema = z.object({
  width: z.number().finite().nonnegative(),
  color: colorRefSchema,
});

export const glowTokenSchema = z.object({
  color: colorRefSchema,
  blur: z.number().finite().nonnegative(),
  spread: z.number().finite().nonnegative().optional(),
  opacity: z.number().finite().min(0).max(1).optional(),
});

function tokenRecord<T extends z.ZodType>(value: T) {
  // Keys are checked here rather than with a key schema so the name problem reaches the message.
  return z.record(z.string(), value).superRefine((record, ctx) => {
    const names = Object.keys(record);
    if (names.length > MAX_TOKENS) ctx.addIssue({ code: "custom", message: `at most ${MAX_TOKENS} tokens per kind` });
    for (const name of names) {
      const issue = tokenNameIssue(name);
      if (issue) ctx.addIssue({ code: "custom", message: issue, path: [name] });
    }
  });
}

const styleSchema = z.object({
  colors: tokenRecord(hexColor).optional(),
  outlines: tokenRecord(outlineTokenSchema).optional(),
  glows: tokenRecord(glowTokenSchema).optional(),
});

const styleUseSchema = z.object({
  fill: tokenNameSchema.optional(),
  stroke: tokenNameSchema.optional(),
  outline: tokenNameSchema.optional(),
  glow: tokenNameSchema.optional(),
});

const colorStopSchema = z
  .object({
    offset: z.number().finite().min(0).max(1),
    color: hexColor,
  })
  .meta({ id: "colorStop" });

const linearGradientSchema = z.object({
  type: z.literal("linear"),
  angle: z.number().finite().optional(),
  x1: z.number().finite().optional(),
  y1: z.number().finite().optional(),
  x2: z.number().finite().optional(),
  y2: z.number().finite().optional(),
  stops: z.array(colorStopSchema).min(2),
});

const radialGradientSchema = z.object({
  type: z.literal("radial"),
  cx: z.number().finite().optional(),
  cy: z.number().finite().optional(),
  r: z.number().finite().nonnegative().optional(),
  fx: z.number().finite().optional(),
  fy: z.number().finite().optional(),
  stops: z.array(colorStopSchema).min(2),
});

const patternPaintSchema = z.object({
  type: z.literal("pattern"),
  kind: z.enum(["dots", "lines", "grid"]),
  color: hexColor,
  background: hexColor.nullable().optional(),
  size: z.number().finite().positive().max(2000).optional(),
  weight: z.number().finite().min(0).max(1).optional(),
  angle: z.number().finite().optional(),
});

const noisePaintSchema = z.object({
  type: z.literal("noise"),
  color: hexColor,
  amount: z.number().finite().min(0).max(1).optional(),
  scale: z.number().finite().positive().max(500).optional(),
  seed: z.number().int().optional(),
});

export const paintSchema: z.ZodType<Paint> = z.union([
  hexColor,
  linearGradientSchema,
  radialGradientSchema,
  patternPaintSchema,
  noisePaintSchema,
  z.null(),
]).meta({ id: "paint" });

const dropShadowSchema = z.object({
  type: z.literal("dropShadow"),
  x: z.number().finite(),
  y: z.number().finite(),
  blur: z.number().finite().nonnegative(),
  spread: z.number().finite().nonnegative().default(DEFAULTS.effect.spread),
  color: hexColor,
  opacity: z.number().finite().min(0).max(1).default(DEFAULTS.effect.opacity),
});

const outerGlowSchema = z.object({
  type: z.literal("outerGlow"),
  blur: z.number().finite().nonnegative(),
  spread: z.number().finite().nonnegative().default(DEFAULTS.effect.spread),
  color: hexColor,
  opacity: z.number().finite().min(0).max(1).default(DEFAULTS.effect.opacity),
});

const innerShadowSchema = z.object({
  type: z.literal("innerShadow"),
  x: z.number().finite(),
  y: z.number().finite(),
  blur: z.number().finite().nonnegative(),
  spread: z.number().finite().nonnegative().default(DEFAULTS.effect.spread),
  color: hexColor,
  opacity: z.number().finite().min(0).max(1).default(DEFAULTS.effect.opacity),
});

const innerGlowSchema = z.object({
  type: z.literal("innerGlow"),
  blur: z.number().finite().nonnegative(),
  spread: z.number().finite().nonnegative().default(DEFAULTS.effect.spread),
  color: hexColor,
  opacity: z.number().finite().min(0).max(1).default(DEFAULTS.effect.opacity),
});

const layerBlurSchema = z.object({
  type: z.literal("layerBlur"),
  blur: z.number().finite().nonnegative(),
});

const outerStrokeSchema = z.object({
  type: z.literal("outerStroke"),
  width: z.number().finite().nonnegative(),
  color: hexColor,
  opacity: z.number().finite().min(0).max(1).default(DEFAULTS.effect.opacity),
  join: z.enum(["miter", "round", "bevel"]).default("round"),
});

export const effectSchema = z.discriminatedUnion("type", [
  outerStrokeSchema,
  dropShadowSchema,
  outerGlowSchema,
  innerShadowSchema,
  innerGlowSchema,
  layerBlurSchema,
]);

export const outlineSchema = z.object({
  stroke: paintSchema,
  strokeWidth: z.number().finite().nonnegative(),
  strokeLineJoin: z.enum(["miter", "round", "bevel"]).optional(),
  detail: z.boolean().optional(),
  detailWidth: z.number().finite().nonnegative().optional(),
});

export const textPathSchema = z.object({
  d: z.string().min(1),
  startOffset: z.number().finite().min(0).max(1).optional(),
});

export const textMetricsSchema = z.object({
  key: z.string(),
  box: z.tuple([z.number().finite(), z.number().finite(), z.number().finite(), z.number().finite()]),
  lineX: z.array(z.number().finite()),
  runs: z.array(z.array(z.object({ text: z.string(), x: z.number().finite(), fontFamily: z.string() }))).optional(),
  lines: z.array(z.string()).optional(),
});

const placementRef = z.string().min(1).max(200);
const siblingRef = placementRef.refine((ref) => ref !== "parent");
/** left/right/top/bottom: a ref to align with, or a number = inset from that parent edge. */
const edgeRef = z.union([placementRef, z.number().finite()]);
const EDGE_KEYS = ["left", "right", "top", "bottom"];

export type Axis = "x" | "y";
const PLACEMENT_KEYS: Record<Axis, string[]> = { x: ["center", "left", "right"], y: ["middle", "top", "bottom", "below", "above"] };
/** The accepted forms, one example each; every placement error ends with these. */
export const PLACEMENT_FORMS: Record<Axis, string> = {
  x: 'x: 120 | x: {center: "parent"} (or left/right; a sibling name works too) | x: {left: 16} (or right; inset from the parent edge)',
  y: 'y: 120 | y: {middle: "parent"} (or top/bottom; a sibling name works too) | y: {top: 370} (or bottom; inset from the parent edge) | y: {below: "star", gap: 16} (or above)',
};

/** Echo a bad value, cut short so a huge one does not flood the error. */
function shown(value: unknown): string {
  const text = JSON.stringify(value) ?? String(value);
  return text.length > 60 ? `${text.slice(0, 57)}...` : text;
}

/** What is wrong with a placement value the schema rejected. */
function placementProblem(axis: Axis, input: unknown): string {
  if (input === null || typeof input !== "object" || Array.isArray(input)) return `${axis} must be a number or an object, got ${shown(input)}`;
  const value = input as Record<string, unknown>;
  const keys = Object.keys(value).filter((key) => key !== "gap");
  if (keys.length === 0) return value.gap === undefined ? `${axis} is empty` : `gap needs below or above`;
  if (keys.length > 1) return `${axis} takes one key, got ${shown(keys)}`;
  const key = keys[0];
  if (!PLACEMENT_KEYS[axis].includes(key)) {
    const other: Axis = axis === "x" ? "y" : "x";
    return PLACEMENT_KEYS[other].includes(key) ? `${key} is for ${other}; ${axis} takes ${PLACEMENT_KEYS[axis].join("|")}` : `unknown ${axis} key ${shown(key)}`;
  }
  const ref = value[key];
  const stacked = key === "below" || key === "above";
  if (!stacked && value.gap !== undefined) return `gap works only with below/above`;
  const edge = EDGE_KEYS.includes(key);
  if (edge && typeof ref === "number") return `${key} offset must be a finite number`;
  if (typeof ref !== "string" || ref === "") return `${key} must be "parent" or a sibling name${edge ? " (or a number offset)" : ""}, got ${shown(ref)}`;
  if (stacked && ref === "parent") return `${key} needs a sibling name, not "parent" (use top/bottom for the parent)`;
  if (stacked && value.gap === undefined) return `${key} needs a number gap`;
  if (stacked && typeof value.gap !== "number") return `gap must be a number, got ${shown(value.gap)}`;
  return `${key} name is too long`;
}

/** A short error naming the problem, then the accepted forms. */
export function placementError(axis: Axis, input: unknown): string {
  return `${placementProblem(axis, input)}. Use ${PLACEMENT_FORMS[axis]}`;
}

/** Node x: a number, or a placement resolved against drawn boxes. */
export const xPlacementSchema = z.union(
  [
    z.number().finite(),
    z.strictObject({ center: placementRef }), z.strictObject({ left: edgeRef }), z.strictObject({ right: edgeRef }),
  ],
);

/** Node y: a number, or a placement resolved against drawn boxes. */
export const yPlacementSchema = z.union(
  [
    z.number().finite(),
    z.strictObject({ middle: placementRef }),
    z.strictObject({ top: edgeRef }),
    z.strictObject({ bottom: edgeRef }),
    z.strictObject({ below: siblingRef, gap: z.number().finite() }),
    z.strictObject({ above: siblingRef, gap: z.number().finite() }),
  ],
);

const textAlignSchema = z.enum(["left", "center", "right"]);
export const textAutoResizeSchema = z.enum(["auto-width", "fixed-width"]);

export const colorAdjustSchema = z.object({
  brightness: z.number().finite().min(-1).max(1).optional(),
  contrast: z.number().finite().min(-1).max(1).optional(),
  saturation: z.number().finite().min(-1).max(1).optional(),
  hue: z.number().finite().optional(),
  tint: z.object({ color: hexColor, amount: z.number().finite().min(0).max(1) }).nullable().optional(),
});

export const vignetteSchema = z.object({
  amount: z.number().finite().min(0).max(1),
  size: z.number().finite().min(0).max(1).optional(),
  color: hexColor.optional(),
});

const n = () => z.number().finite();
export const shapeSpecSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("rays"), count: n().int().min(2).max(360).optional(), spread: n().min(0).max(1).optional(), inner: n().min(0).max(1).optional(), rotation: n().optional() }),
  z.object({ kind: z.literal("speedLines"), count: n().int().min(3).max(720).optional(), inner: n().min(0).max(1).optional(), jitter: n().min(0).max(1).optional(), thickness: n().positive().optional(), seed: n().int().optional() }),
  z.object({ kind: z.literal("burst"), points: n().int().min(3).max(200).optional(), inner: n().min(0).max(1).optional(), jitter: n().min(0).max(1).optional(), rotation: n().optional(), seed: n().int().optional() }),
  z.object({ kind: z.literal("sparkle"), pinch: n().min(0).max(1).optional() }),
  z.object({ kind: z.literal("bubble"), body: z.enum(["ellipse", "box"]).optional(), radius: n().min(0).max(0.5).optional(), tailX: n().optional(), tailY: n().optional(), tailWidth: n().nonnegative().optional() }),
]);

export const blendModeSchema = z.enum([
  "normal",
  "multiply",
  "screen",
  "overlay",
  "darken",
  "lighten",
  "color-dodge",
  "color-burn",
  "hard-light",
  "soft-light",
  "difference",
  "exclusion",
  "hue",
  "saturation",
  "color",
  "luminosity",
]);

const baseFields = {
  id: z.string().min(1),
  name: z.string().min(1),
  x: z.number().finite(),
  y: z.number().finite(),
  width: z.number().finite().nonnegative(),
  height: z.number().finite().nonnegative(),
  rotation: z.number().finite(),
  scaleX: z.number().finite().default(DEFAULTS.node.scaleX),
  scaleY: z.number().finite().default(DEFAULTS.node.scaleY),
  opacity: z.number().finite().min(0).max(1),
  visible: z.boolean(),
  locked: z.boolean(),
  strokeAlign: z.enum(["inside", "center", "outside"]).default(DEFAULTS.node.strokeAlign),
  strokeLineJoin: z.enum(["miter", "round", "bevel"]).default(DEFAULTS.node.strokeLineJoin),
  strokeLineCap: z.enum(["butt", "round", "square"]).default(DEFAULTS.node.strokeLineCap),
  effects: z.array(effectSchema).default(() => [...DEFAULTS.node.effects]),
  pivotX: z.number().finite().optional(),
  pivotY: z.number().finite().optional(),
  seam: z.boolean().optional(),
  role: z.enum(["shape", "decor"]).optional(),
  blendMode: blendModeSchema.optional(),
  adjust: colorAdjustSchema.nullable().optional(),
  use: styleUseSchema.optional(),
};

export const designNodeSchema: z.ZodType<DesignNode> = z.lazy(() =>
  z.union([
    z.object({
      ...baseFields,
      type: z.literal("rect"),
      fill: paintSchema,
      stroke: paintSchema,
      strokeWidth: z.number().finite().nonnegative(),
      cornerRadius: z.number().finite().nonnegative(),
    }),
    z.object({
      ...baseFields,
      type: z.literal("ellipse"),
      fill: paintSchema,
      stroke: paintSchema,
      strokeWidth: z.number().finite().nonnegative(),
    }),
    z.object({
      ...baseFields,
      type: z.literal("line"),
      fill: z.null(),
      stroke: paintSchema,
      strokeWidth: z.number().finite().nonnegative(),
      x1: z.number().finite(),
      y1: z.number().finite(),
      x2: z.number().finite(),
      y2: z.number().finite(),
    }),
    z.object({
      ...baseFields,
      type: z.literal("path"),
      d: z.string().min(1),
      fill: paintSchema,
      stroke: paintSchema,
      strokeWidth: z.number().finite().nonnegative(),
      shape: shapeSpecSchema.optional(),
      widthProfile: z.array(z.number().finite().nonnegative()).min(2).max(64).optional(),
    }),
    z.object({
      ...baseFields,
      type: z.literal("text"),
      content: z.string(),
      fontFamily: z.string().min(1),
      fontSize: z.number().finite().positive(),
      fontWeight: z.number().finite().positive(),
      textAlign: textAlignSchema.optional(),
      letterSpacing: z.number().finite().optional(),
      lineHeight: z.number().finite().positive().optional(),
      textAutoResize: textAutoResizeSchema.optional(),
      textPath: textPathSchema.nullable().optional(),
      metrics: textMetricsSchema.optional(),
      fill: paintSchema,
      stroke: paintSchema,
      strokeWidth: z.number().finite().nonnegative(),
    }),
    z.object({
      ...baseFields,
      type: z.literal("image"),
      src: z.string().min(1),
      fill: z.null(),
      stroke: paintSchema,
      strokeWidth: z.number().finite().nonnegative(),
      fit: z.enum(["fill", "cover", "contain"]).optional(),
      cornerRadius: z.number().finite().nonnegative().optional(),
    }),
    z.object({
      ...baseFields,
      type: z.literal("group"),
      fill: z.null(),
      stroke: z.null(),
      strokeWidth: z.number().finite().nonnegative(),
      children: z.array(designNodeSchema),
      outline: outlineSchema.nullable().default(DEFAULTS.node.outline),
      clip: z.boolean().default(DEFAULTS.node.clip),
      mask: z.enum(["alpha", "luminance"]).nullable().optional(),
      component: z.boolean().optional(),
      instanceOf: z.string().min(1).nullable().optional(),
      overrides: z.record(z.string(), z.record(z.string(), z.unknown())).nullable().optional(),
    }),
  ]) as z.ZodType<DesignNode>,
);

const frameSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  x: z.number().finite(),
  y: z.number().finite(),
  width: z.number().finite().positive(),
  height: z.number().finite().positive(),
  fill: z.union([hexColor, z.null()]),
  children: z.array(designNodeSchema),
  adjust: colorAdjustSchema.nullable().optional(),
  vignette: vignetteSchema.nullable().optional(),
});

const pageSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  frames: z.array(frameSchema),
});

export const documentStampSchema = z.string().regex(/^[a-f0-9]{64}$/);

export const documentSchema: z.ZodType<DesignDocument> = z.object({
  version: z.literal(DEFAULTS.documentVersion),
  name: z.string().min(1),
  revision: z.number().int().nonnegative(),
  style: styleSchema.optional(),
  pages: z.array(pageSchema).min(1),
});

export class DocumentValidationError extends Error {
  readonly issues: string[];

  constructor(issues: string[]) {
    super(`Invalid design document: ${issues.join("; ")}`);
    this.name = "DocumentValidationError";
    this.issues = issues;
  }
}

export function parseDocument(raw: unknown): DesignDocument {
  const result = documentSchema.safeParse(raw);
  if (!result.success) {
    const issues = result.error.issues.map((issue) => {
      const path = issue.path.length ? issue.path.join(".") : "(root)";
      return `${path}: ${issue.message}`;
    });
    throw new DocumentValidationError(issues);
  }
  return result.data;
}

