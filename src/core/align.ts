import { findNodeLocation, updateNodes } from "./document.js";
import { drawnBoxInParent, drawnLocalBox, type Box } from "./transform.js";
import type { DesignDocument, DesignNode } from "./types.js";

export type AlignTo = "left" | "center" | "right" | "top" | "middle" | "bottom";
export type AlignRelativeTo = "auto" | "parent" | "selection";
export type DistributeAxis = "horizontal" | "vertical";

interface Placed {
  node: DesignNode;
  box: Box;
}

/** Nodes with their drawn (ink) boxes in their shared parent's space. */
function siblingsWithBoxes(doc: DesignDocument, ids: string[]): { placed: Placed[]; parentBox: Box } {
  if (ids.length === 0) throw new Error("ids is empty");
  const locations = ids.map((id) => {
    const location = findNodeLocation(doc, id);
    if (!location) throw new Error(`Node not found: ${id}`);
    return location;
  });
  const parent = locations[0].parent;
  if (locations.some((location) => location.parent !== parent)) {
    throw new Error("Align and distribute need nodes with the same parent. Group them or align each parent's nodes separately.");
  }
  const placed = locations.map(({ node }) => {
    const box = drawnBoxInParent(node);
    if (!box) throw new Error(`Node is hidden and has no box: ${node.id}`);
    return { node, box };
  });
  let parentBox: Box;
  if (Array.isArray(parent)) {
    const group = locations[0].ancestors[locations[0].ancestors.length - 1];
    parentBox = drawnLocalBox(group) ?? { minX: 0, minY: 0, maxX: group.width, maxY: group.height };
  } else {
    parentBox = { minX: 0, minY: 0, maxX: parent.width, maxY: parent.height };
  }
  return { placed, parentBox };
}

function union(boxes: Box[]): Box {
  return {
    minX: Math.min(...boxes.map((box) => box.minX)),
    minY: Math.min(...boxes.map((box) => box.minY)),
    maxX: Math.max(...boxes.map((box) => box.maxX)),
    maxY: Math.max(...boxes.map((box) => box.maxY)),
  };
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function move(placed: Placed, dx: number, dy: number): { id: string; patch: Record<string, unknown> } {
  return { id: placed.node.id, patch: { x: round2(placed.node.x + dx), y: round2(placed.node.y + dy) } };
}

/**
 * Align drawn boxes (glyph ink for text, after rotation/scale) to the parent (frame or group)
 * or to the selection's union. "auto" uses the parent for one node and the selection otherwise.
 */
export function alignNodes(
  doc: DesignDocument,
  ids: string[],
  align: AlignTo,
  relativeTo: AlignRelativeTo = "auto",
): DesignDocument {
  const { placed, parentBox } = siblingsWithBoxes(doc, ids);
  const useParent = relativeTo === "parent" || (relativeTo === "auto" && placed.length === 1);
  const target = useParent ? parentBox : union(placed.map((item) => item.box));
  const patches = placed.map((item) => {
    const { box } = item;
    switch (align) {
      case "left":
        return move(item, target.minX - box.minX, 0);
      case "center":
        return move(item, (target.minX + target.maxX) / 2 - (box.minX + box.maxX) / 2, 0);
      case "right":
        return move(item, target.maxX - box.maxX, 0);
      case "top":
        return move(item, 0, target.minY - box.minY);
      case "middle":
        return move(item, 0, (target.minY + target.maxY) / 2 - (box.minY + box.maxY) / 2);
      case "bottom":
        return move(item, 0, target.maxY - box.maxY);
      default: {
        const exhaustive: never = align;
        throw new Error(`Unknown align: ${String(exhaustive)}`);
      }
    }
  });
  return updateNodes(doc, patches);
}

/**
 * Equal gaps between drawn boxes along an axis. Without gap, the outermost nodes stay put
 * (needs 3+ nodes). With gap, nodes are packed from the first one with that spacing.
 */
export function distributeNodes(
  doc: DesignDocument,
  ids: string[],
  axis: DistributeAxis,
  gap?: number,
): DesignDocument {
  const { placed } = siblingsWithBoxes(doc, ids);
  const min = (box: Box) => (axis === "horizontal" ? box.minX : box.minY);
  const size = (box: Box) => (axis === "horizontal" ? box.maxX - box.minX : box.maxY - box.minY);
  const sorted = [...placed].sort((a, b) => min(a.box) - min(b.box));
  if (gap === undefined && sorted.length < 3) throw new Error("distribute needs 3 or more nodes (or pass gap)");
  if (sorted.length < 2) throw new Error("distribute needs 2 or more nodes");
  const first = sorted[0].box;
  const last = sorted[sorted.length - 1].box;
  const span = (axis === "horizontal" ? last.maxX : last.maxY) - min(first);
  const total = sorted.reduce((sum, item) => sum + size(item.box), 0);
  const spacing = gap ?? (span - total) / (sorted.length - 1);
  let cursor = min(first);
  const patches = sorted.map((item) => {
    const delta = cursor - min(item.box);
    cursor += size(item.box) + spacing;
    return axis === "horizontal" ? move(item, delta, 0) : move(item, 0, delta);
  });
  return updateNodes(doc, patches);
}
