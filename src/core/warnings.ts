import { contributesToOutline } from "./boolean.js";
import { firstChildIsMask } from "./group-mask.js";
import { hasPaint } from "./paint.js";
import { SAFE_AREA_INSET } from "./safe-area.js";
import { drawnBoxInParent, drawnLocalBox, type Box } from "./transform.js";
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

/** A node covering this share of the frame on both axes is a background, not content. */
const BACKGROUND_COVERAGE = 0.92;
/** Content center farther than this share of the frame from its center is off_center for the union. */
const OFF_CENTER_RATIO = 0.08;
/** One node's center within OFF_CENTER_RATIO but more than this many px from center is a near miss. */
const NEAR_MISS_PX = 2;

function box4(box: Box): [number, number, number, number] {
  return [round2(box.minX), round2(box.minY), round2(box.maxX), round2(box.maxY)];
}

function coverage(min: number, max: number, size: number): number {
  return (Math.min(max, size) - Math.max(min, 0)) / size;
}

function isBackground(box: Box, frame: Frame): boolean {
  if (box.minX <= 0 && box.minY <= 0 && box.maxX >= frame.width && box.maxY >= frame.height) return true;
  return (
    coverage(box.minX, box.maxX, frame.width) >= BACKGROUND_COVERAGE &&
    coverage(box.minY, box.maxY, frame.height) >= BACKGROUND_COVERAGE
  );
}

function movePatch(node: DesignNode, dx: number, dy: number): { x?: number; y?: number } {
  const patch: { x?: number; y?: number } = {};
  if (dx !== 0) patch.x = round2(node.x + dx);
  if (dy !== 0) patch.y = round2(node.y + dy);
  return patch;
}

/** Drawn box of the frame's visible content (no stroke or effects), or null when empty. */
export function frameContentBounds(frame: Frame): Box | null {
  const boxes = frame.children.flatMap((node) => (node.visible ? (drawnBoxInParent(node) ?? []) : []));
  return boxes.length ? union(boxes) : null;
}

function union(boxes: Box[]): Box {
  return {
    minX: Math.min(...boxes.map((box) => box.minX)),
    minY: Math.min(...boxes.map((box) => box.minY)),
    maxX: Math.max(...boxes.map((box) => box.maxX)),
    maxY: Math.max(...boxes.map((box) => box.maxY)),
  };
}

/**
 * near_edge and off_center for the union of visible top-level nodes, leaving out full-frame
 * backgrounds. Also a per-node off_center when one node's center misses the frame center by
 * more than NEAR_MISS_PX but no more than OFF_CENTER_RATIO on an axis (an intended center).
 */
export function layoutWarnings(frame: Frame): DesignWarning[] {
  const content = frame.children.flatMap((node) => {
    const box = node.visible ? drawnBoxInParent(node) : null;
    return box && !isBackground(box, frame) ? [{ node, box }] : [];
  });
  if (content.length === 0) return [];
  const { minX, minY, maxX, maxY } = union(content.map((item) => item.box));
  const bounds = box4({ minX, minY, maxX, maxY });
  const target = content[0].node;
  const warnings: DesignWarning[] = [];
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
      suggest: { id: target.id, patch: movePatch(target, edgeDx, edgeDy) },
    });
  }
  const dx = frame.width / 2 - (minX + maxX) / 2;
  const dy = frame.height / 2 - (minY + maxY) / 2;
  if (Math.abs(dx) > frame.width * OFF_CENTER_RATIO || Math.abs(dy) > frame.height * OFF_CENTER_RATIO) {
    warnings.push({
      code: "off_center",
      contentBounds: bounds,
      dx: round2(dx),
      dy: round2(dy),
      suggest: { id: target.id, patch: movePatch(target, dx, dy) },
    });
  }
  const nearMiss = (offset: number, size: number) =>
    Math.abs(offset) > NEAR_MISS_PX && Math.abs(offset) <= size * OFF_CENTER_RATIO ? offset : 0;
  for (const { node, box } of content) {
    const ndx = nearMiss(frame.width / 2 - (box.minX + box.maxX) / 2, frame.width);
    const ndy = nearMiss(frame.height / 2 - (box.minY + box.maxY) / 2, frame.height);
    if (ndx === 0 && ndy === 0) continue;
    warnings.push({
      code: "off_center",
      id: node.id,
      contentBounds: box4(box),
      dx: round2(ndx),
      dy: round2(ndy),
      suggest: { id: node.id, patch: movePatch(node, ndx, ndy) },
    });
  }
  return warnings;
}

export function seamNoEffectWarning(id: string): DesignWarning {
  return { code: "seam_no_effect", id };
}
