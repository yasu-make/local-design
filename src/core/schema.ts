import { z } from "zod";
import { DEFAULTS } from "../constants.js";
import type { DesignDocument, DesignNode } from "./types.js";

const hexColor = z
  .string()
  .regex(/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/, "color must be #RGB, #RRGGBB, or #RRGGBBAA");

const colorOrNull = z.union([hexColor, z.null()]);

const baseFields = {
  id: z.string().min(1),
  name: z.string().min(1),
  x: z.number().finite(),
  y: z.number().finite(),
  width: z.number().finite().nonnegative(),
  height: z.number().finite().nonnegative(),
  rotation: z.number().finite(),
  opacity: z.number().finite().min(0).max(1),
  visible: z.boolean(),
  locked: z.boolean(),
};

export const designNodeSchema: z.ZodType<DesignNode> = z.lazy(() =>
  z.union([
    z.object({
      ...baseFields,
      type: z.literal("rect"),
      fill: colorOrNull,
      stroke: colorOrNull,
      strokeWidth: z.number().finite().nonnegative(),
      cornerRadius: z.number().finite().nonnegative(),
    }),
    z.object({
      ...baseFields,
      type: z.literal("ellipse"),
      fill: colorOrNull,
      stroke: colorOrNull,
      strokeWidth: z.number().finite().nonnegative(),
    }),
    z.object({
      ...baseFields,
      type: z.literal("line"),
      fill: z.null(),
      stroke: colorOrNull,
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
      fill: colorOrNull,
      stroke: colorOrNull,
      strokeWidth: z.number().finite().nonnegative(),
    }),
    z.object({
      ...baseFields,
      type: z.literal("text"),
      content: z.string(),
      fontFamily: z.string().min(1),
      fontSize: z.number().finite().positive(),
      fontWeight: z.number().finite().positive(),
      fill: colorOrNull,
      stroke: colorOrNull,
      strokeWidth: z.number().finite().nonnegative(),
    }),
    z.object({
      ...baseFields,
      type: z.literal("image"),
      src: z.string().min(1),
      fill: z.null(),
      stroke: colorOrNull,
      strokeWidth: z.number().finite().nonnegative(),
    }),
    z.object({
      ...baseFields,
      type: z.literal("group"),
      fill: z.null(),
      stroke: z.null(),
      strokeWidth: z.number().finite().nonnegative(),
      children: z.array(designNodeSchema),
    }),
  ]),
);

export const frameSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  x: z.number().finite(),
  y: z.number().finite(),
  width: z.number().finite().positive(),
  height: z.number().finite().positive(),
  fill: colorOrNull,
  children: z.array(designNodeSchema),
});

export const pageSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  frames: z.array(frameSchema).min(1),
});

export const documentSchema: z.ZodType<DesignDocument> = z.object({
  version: z.literal(DEFAULTS.documentVersion),
  name: z.string().min(1),
  revision: z.number().int().nonnegative(),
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

export function formatValidationError(error: unknown): string {
  if (error instanceof DocumentValidationError) {
    return error.message;
  }
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}
