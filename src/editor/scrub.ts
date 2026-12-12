/** Dragging a number field's label left or right changes its value (like Figma). */

/** Pixels the pointer must move before a press on the label becomes a drag (仮). Less is a click. */
export const SCRUB_THRESHOLD = 3;

export interface ScrubKeys {
  shiftKey: boolean;
  altKey: boolean;
}

export interface ScrubRange {
  step: number;
  min?: number;
  max?: number;
}

/** Change per pixel: the field's step, ×10 with Shift, ×0.1 with Alt (仮, as in Figma). */
function scrubRate(step: number, keys: ScrubKeys): number {
  return step * (keys.shiftKey ? 10 : keys.altKey ? 0.1 : 1);
}

/** Digits after the point, without float noise (0.1 × 0.05 is 0.005). */
export function decimalsOf(n: number): number {
  return String(Number(n.toPrecision(12))).split(".")[1]?.length ?? 0;
}

/**
 * Pixels the pointer moved since the last pointermove: movementX while the label holds the pointer lock (the cursor
 * stays put, so a drag never stops at the window edge), otherwise the change in clientX. Moves before the lock were
 * counted by clientX and movementX only covers later ones, so nothing is counted twice.
 */
export function scrubDelta(event: { clientX: number; movementX: number }, lastX: number, locked: boolean): number {
  return locked ? event.movementX : event.clientX - lastX;
}

/**
 * The unrounded value after the pointer moved dx pixels, kept in range so turning back moves the value at once.
 * Keys apply to this move only, so pressing Shift mid-drag does not jump.
 */
export function scrubMove(raw: number, dx: number, keys: ScrubKeys, range: ScrubRange): number {
  return clamp(raw + dx * scrubRate(range.step, keys), range);
}

/** The value to show: rounded to the digits of the step in use (0.1 with Alt on a step of 1), still in range. */
export function scrubValue(raw: number, keys: ScrubKeys, range: ScrubRange): number {
  const decimals = Math.max(decimalsOf(range.step), decimalsOf(scrubRate(range.step, keys)));
  return clamp(Number(raw.toFixed(decimals)), range);
}

export function clamp(value: number, { min, max }: Pick<ScrubRange, "min" | "max">): number {
  return Math.min(max ?? Infinity, Math.max(min ?? -Infinity, value));
}
