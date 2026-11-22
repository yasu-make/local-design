import { isStructuralNode } from "./boolean.js";
import { hasPaint } from "./paint.js";
import { localContentBox } from "./transform.js";
import type { DesignNode, Frame, GroupNode } from "./types.js";

function outlinedDecorWarning(group: GroupNode): string | null {
  if (!group.outline || !hasPaint(group.outline.stroke) || group.outline.strokeWidth <= 0) return null;
  const kids = group.clip ? group.children.slice(1) : group.children;
  const visible = kids.filter((node) => node.visible);
  if (visible.length === 0) return null;
  const structural = visible.filter(isStructuralNode);
  if (structural.length === 0) {
    return `Group ${group.id} has outline but every child is role:"decor" or seam:false, so no outline or seam is drawn. Use decor only on highlights, not the body.`;
  }
  const largest = [...visible].sort((a, b) => b.width * b.height - a.width * a.height)[0];
  if (largest && !isStructuralNode(largest)) {
    return `Group ${group.id} outline skips the largest child because it is role:"decor" or seam:false.`;
  }
  return null;
}

export function collectNodeWarnings(nodes: DesignNode[]): string[] {
  const out: string[] = [];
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

export function layoutWarnings(frame: Frame): string[] {
  const visible = frame.children.filter((node) => node.visible);
  if (visible.length === 0) return [];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const node of visible) {
    const box = localContentBox(node);
    minX = Math.min(minX, node.x + box.minX);
    minY = Math.min(minY, node.y + box.minY);
    maxX = Math.max(maxX, node.x + box.maxX);
    maxY = Math.max(maxY, node.y + box.maxY);
  }
  if (!Number.isFinite(minX)) return [];
  const warnings: string[] = [];
  const marginX = frame.width * 0.04;
  const marginY = frame.height * 0.04;
  if (minX < marginX || minY < marginY || maxX > frame.width - marginX || maxY > frame.height - marginY) {
    warnings.push("Content is within 4% of the frame edge. Inset the icon.");
  }
  const offsetX = Math.abs((minX + maxX) / 2 - frame.width / 2);
  const offsetY = Math.abs((minY + maxY) / 2 - frame.height / 2);
  if (offsetX > frame.width * 0.08 || offsetY > frame.height * 0.08) {
    warnings.push("Content is off-center. Move it toward the frame center.");
  }
  return warnings;
}
