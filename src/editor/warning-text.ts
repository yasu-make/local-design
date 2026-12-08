import { parseHexColor } from "../core/color";
import type { DesignWarning } from "../core/types";
import { COPY } from "./copy";

const W = COPY.warnings;

function px(value: number): number {
  return Math.max(1, Math.round(Math.abs(value)));
}

/** "12px right, 3px up" for a move of (dx, dy); zero axes are left out. */
function moves(dx: number, dy: number): string {
  const parts: string[] = [];
  if (Math.abs(dx) >= 0.05) parts.push(`${px(dx)}px ${dx > 0 ? W.right : W.left}`);
  if (Math.abs(dy) >= 0.05) parts.push(`${px(dy)}px ${dy > 0 ? W.down : W.up}`);
  return parts.join(", ");
}

function isDark(hex: string): boolean {
  try {
    const { r, g, b } = parseHexColor(hex);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b < 128;
  } catch {
    return false;
  }
}

/** Short, actionable sentence for one warning. */
export function warningText(warning: DesignWarning): string {
  switch (warning.code) {
    case "near_edge":
      return W.nearEdge(moves(warning.dx, warning.dy));
    case "off_center":
      return W.offCenter(moves(warning.dx, warning.dy));
    case "text_overflow": {
      const sides = (["left", "top", "right", "bottom"] as const).filter((side) => warning.overflow[side] > 0);
      const most = Math.max(...sides.map((side) => warning.overflow[side]), 0);
      return W.textOverflow(px(most), sides.join(", "));
    }
    case "low_contrast":
      return W.lowContrast(Math.round(warning.ratio * 10) / 10, isDark(warning.background));
    case "decor_all":
      return W.decorAll;
    case "decor_largest":
      return W.decorLargest;
    case "seam_no_effect":
      return W.seamNoEffect;
    case "font_missing":
    case "font_variable":
      return warning.message;
  }
}

/** Node to select when the warning is clicked. */
export function warningTargetId(warning: DesignWarning): string {
  switch (warning.code) {
    case "near_edge":
    case "off_center":
      return warning.suggest.id;
    case "decor_largest":
      return warning.childId;
    default:
      return warning.id;
  }
}
