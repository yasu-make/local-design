import { z } from "zod";
import { HISTORY_LIMIT } from "./history.js";
import { documentSchema, documentStampSchema } from "./schema.js";

export const HANDOFF_TTL = 30_000;
const editorSchema = z.strictObject({
  filePath: z.string().min(1),
  history: z.strictObject({
    current: documentSchema,
    past: z.array(documentSchema).max(HISTORY_LIMIT),
    future: z.array(documentSchema).max(HISTORY_LIMIT),
  }),
  stamp: documentStampSchema,
  dirty: z.boolean(),
  conflict: documentStampSchema.nullable(),
  selectedIds: z.array(z.string()),
  selectedFrameId: z.string().nullable(),
  view: z.strictObject({
    zoom: z.number().min(0.1).max(8),
    pan: z.strictObject({ x: z.number(), y: z.number() }),
  }),
  dropKey: z.string().optional(),
});

export const handoffSchema = z.union([editorSchema, z.strictObject({ filePath: z.null() })]);
export type EditorSnapshot = z.infer<typeof editorSchema>;
export type Handoff = z.infer<typeof handoffSchema>;
