import type { Frame } from "./types.js";

/** Null frame fill is transparent. Explicit transparent=true also skips a solid fill. Never invent white. */
export function isExportTransparent(frame: Frame, transparent?: boolean): boolean {
  if (transparent === true) return true;
  return frame.fill == null;
}
