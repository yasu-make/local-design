import { contributesToOutline } from "./boolean.js";
import { firstChildIsMask } from "./group-mask.js";
import { hasPaint } from "./paint.js";
import { SAFE_AREA_INSET } from "./safe-area.js";
import { drawnBoxInParent, drawnLocalBox } from "./transform.js";
import type { DesignNode, DesignWarning, Frame, GroupNode } from "./types.js";

function contentArea(node: DesignNode): number {
  const box = drawnLocalBox(node) ?? drawnBoxInParent(node);
  if (!box) return 0;
  return Math.max(0, box.maxX - box.minX) * Math.max(0, box.maxY - box.minY);
}

function outlinedDecorWarning(group: GroupNode): DesignWarning | null {
  if (!group.outline || !hasPaint(group.outline.stroke) || group.outline.strokeWidth <= 0) return null;
  const kids = firstChildIsMask(group) ? group.children.slice(1) : group.children;
  const visible = kids.filter((node) => node.visible);
  if (visible.length === 0) return null;
  const outlined = visible.filter(contributesToOutline);
  if (outlined.length === 0) {
    return { code: "decor_all", id: group.id };
  }
  const largest = [...visible].sort((a, b) => contentArea(b) - contentArea(a))[0];
  if (largest && !contributesToOutline(largest)) {
    return { code: "decor_largest", id: group.id, childId: largest.id };
  }
  return null;
}

export function collectNodeWarnings(nodes: DesignNode[]): DesignWarning[] {
  const out: DesignWarning[] = [];
  const walk = (node: DesignNode) => {
    if (node.type === "group") {
      const warning = outlinedDecorWarning(node);
      if (warning) out.push(warning);
      for (const child of node.children) walk(child);
    }
  };
  for (const node of nodes) walk(node);
  return out;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function layoutSuggest(
  frame: Frame,
  dx: number,
  dy: number,
): { id: string; patch: { x?: number; y?: number } } {
  const target = frame.children.find((node) => node.visible) ?? frame.children[0];
  if (!target) {
    return { id: frame.id, patch: { x: round2(dx), y: round2(dy) } };
  }
  const patch: { x?: number; y?: number } = {};
  if (dx !== 0) patch.x = round2(target.x + dx);
  if (dy !== 0) patch.y = round2(target.y + dy);
  return { id: target.id, patch };
}

/** Drawn box of the frame's visible content (no stroke or effects), or null when empty. */
export function frameContentBounds(frame: Frame): { minX: number; minY: number; maxX: number; maxY: number } | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const node of frame.children) {
    if (!node.visible) continue;
    const box = drawnBoxInParent(node);
    if (!box) continue;
    minX = Math.min(minX, box.minX);
    minY = Math.min(minY, box.minY);
    maxX = Math.max(maxX, box.maxX);
    maxY = Math.max(maxY, box.maxY);
  }
  return Number.isFinite(minX) ? { minX, minY, maxX, maxY } : null;
}

export function layoutWarnings(frame: Frame): DesignWarning[] {
  const content = frameContentBounds(frame);
  if (!content) return [];
  const { minX, minY, maxX, maxY } = content;
  const warnings: DesignWarning[] = [];
  const bounds: [number, number, number, number] = [
    round2(minX),
    round2(minY),
    round2(maxX),
    round2(maxY),
  ];
  const marginX = frame.width * SAFE_AREA_INSET;
  const marginY = frame.height * SAFE_AREA_INSET;
  let edgeDx = 0;
  let edgeDy = 0;
  if (minX < marginX) edgeDx += marginX - minX;
  if (maxX > frame.width - marginX) edgeDx -= maxX - (frame.width - marginX);
  if (minY < marginY) edgeDy += marginY - minY;
  if (maxY > frame.height - marginY) edgeDy -= maxY - (frame.height - marginY);
  if (edgeDx !== 0 || edgeDy !== 0) {
    warnings.push({
      code: "near_edge",
      contentBounds: bounds,
      dx: round2(edgeDx),
      dy: round2(edgeDy),
      suggest: layoutSuggest(frame, edgeDx, edgeDy),
    });
  }
  const dx = frame.width / 2 - (minX + maxX) / 2;
  const dy = frame.height / 2 - (minY + maxY) / 2;
  if (Math.abs(dx) > frame.width * 0.08 || Math.abs(dy) > frame.height * 0.08) {
    warnings.push({
      code: "off_center",
      contentBounds: bounds,
      dx: round2(dx),
      dy: round2(dy),
      suggest: layoutSuggest(frame, dx, dy),
    });
  }
  return warnings;
}

export function seamNoEffectWarning(id: string): DesignWarning {
  return { code: "seam_no_effect", id };
}
