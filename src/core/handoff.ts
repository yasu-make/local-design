import { z } from "zod";
import { FILE_EXTENSION } from "../constants.js";
import { HISTORY_LIMIT } from "./history.js";
import { documentSchema, documentStampSchema } from "./schema.js";

export const HANDOFF_TTL = 30_000;
export const MAX_HANDOFF_BYTES = 32 * 1024 * 1024;
export const handoffId = z.uuidv4();

export function validFilePath(path: unknown): path is string {
  return typeof path === "string" && path.length <= 4096 && path.endsWith(FILE_EXTENSION) &&
    !/[\p{Cc}]/u.test(path) && !path.split(/[/\\]/).includes("..");
}

const id = z.string().min(1).max(1024);
const editorSchema = z.strictObject({
  filePath: z.string().refine(validFilePath),
  history: z.strictObject({
    current: documentSchema,
    past: z.array(documentSchema).max(HISTORY_LIMIT),
    future: z.array(documentSchema).max(HISTORY_LIMIT),
  }).refine(h => h.past.length + h.future.length <= HISTORY_LIMIT),
  stamp: documentStampSchema,
  dirty: z.boolean(),
  conflict: documentStampSchema.nullable(),
  selectedIds: z.array(id).max(100_000),
  selectedFrameId: id.nullable(),
  view: z.strictObject({
    zoom: z.number().min(0.1).max(8),
    pan: z.strictObject({ x: z.number(), y: z.number() }),
  }),
  dropKey: z.string().max(4096).regex(/^.+\.design\.json:[a-f0-9]{64}$/).optional(),
});

export const handoffSchema = z.union([editorSchema, z.strictObject({ filePath: z.null() })]);
export type EditorSnapshot = z.infer<typeof editorSchema>;
export type Handoff = z.infer<typeof handoffSchema>;

// Bound work before recursive document validation, including arbitrary instance overrides.
export function parseHandoff(json: unknown): Handoff {
  if (typeof json !== "string" || json.length > MAX_HANDOFF_BYTES ||
      new TextEncoder().encode(json).length > MAX_HANDOFF_BYTES) throw new Error("Invalid handoff");
  const data: unknown = JSON.parse(json);
  let budget = 1_000_000;
  function check(value: unknown, depth: number) {
    if (--budget < 0 || depth > 128 || (typeof value === "number" && !Number.isFinite(value))) {
      throw new Error("Invalid handoff");
    }
    if (!value || typeof value !== "object") return;
    for (const key in value) {
      if (key === "__proto__" || key === "constructor" || key === "prototype") throw new Error("Invalid handoff");
      check((value as Record<string, unknown>)[key], depth + 1);
    }
  }
  check(data, 0);
  return handoffSchema.parse(data);
}
