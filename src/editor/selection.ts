import { findNodeLocation } from "../core/document";
import { unionBoxes } from "../core/export-bounds";
import { nodeFrameMatrix, transformBox, type Box } from "../core/transform";
import type { DesignDocument, DesignNode, Frame } from "../core/types";

/** Provisional (仮): screen pixels a press moves before it is a marquee drag or picks a Shift-move axis. */
export const DRAG_THRESHOLD = 3;
/** Provisional (仮): how far each Cmd+V moves the copies from the copied nodes, added up paste after paste. */
export const PASTE_OFFSET = 10;
/** Shift+rotate steps. */
export const ROTATION_SNAP = 15;

/** The hit node and the groups around it, outermost first. */
function chainOf(doc: DesignDocument, id: string): DesignNode[] {
  const location = findNodeLocation(doc, id);
  return location ? [...location.ancestors, location.node] : [];
}

const parentIdOf = (doc: DesignDocument, id: string) => findNodeLocation(doc, id)?.ancestors.at(-1)?.id;

/**
 * The node a canvas click on `hitId` (the deepest node under the pointer) selects, as in Figma: the outermost group,
 * or, once the selection is inside a group, the node at that level (so a sibling click picks the sibling).
 * `scopes` holds the ids of the selected nodes' parents; `deepest` (Cmd/Ctrl+click) picks the hit node itself.
 */
export function pickTarget(doc: DesignDocument, hitId: string, scopes: ReadonlySet<string>, deepest: boolean): string {
  const chain = chainOf(doc, hitId);
  if (deepest || chain.length === 0) return hitId;
  for (let index = chain.length - 2; index >= 0; index -= 1) {
    if (scopes.has(chain[index]!.id)) return chain[index + 1]!.id;
  }
  return chain[0]!.id;
}

/**
 * A double-click on `hitId`: "enter" picks the next node in, below the selected one under the pointer; "edit" means
 * the selected node is the hit node itself (a text then starts editing); null when no selected node is under it.
 */
export function doubleClickTarget(
  doc: DesignDocument,
  hitId: string,
  selectedIds: string[],
): { kind: "enter" | "edit"; node: DesignNode } | null {
  const chain = chainOf(doc, hitId);
  let index = chain.length - 1;
  while (index >= 0 && !selectedIds.includes(chain[index]!.id)) index -= 1;
  if (index < 0) return null;
  const inner = chain[index + 1];
  return inner ? { kind: "enter", node: inner } : { kind: "edit", node: chain[index]! };
}

/** The group every selected node sits in directly, where Escape goes back to. */
export function sharedParentGroup(doc: DesignDocument, ids: string[]): string | null {
  const parents = ids.map((id) => parentIdOf(doc, id));
  const first = parents[0];
  return first && parents.every((parent) => parent === first) ? first : null;
}

/** A node's selection box (its width and height, transformed) as an axis-aligned box in frame space. */
export function frameBox(node: DesignNode, ancestors: DesignNode[]): Box {
  return transformBox({ minX: 0, minY: 0, maxX: node.width, maxY: node.height }, nodeFrameMatrix(node, ancestors));
}

/** Whether `point` (frame space) falls inside the frame box of any selected node: a press there drags the selection. */
export function pointInSelection(
  items: Array<{ node: DesignNode; ancestors: DesignNode[] }>,
  point: { x: number; y: number },
): boolean {
  return items.some(({ node, ancestors }) => {
    const box = frameBox(node, ancestors);
    return point.x >= box.minX && point.x <= box.maxX && point.y >= box.minY && point.y <= box.maxY;
  });
}

/** Adds `id` to the selection, or takes it out if it is already selected. */
export function toggleSelection(selected: readonly string[], id: string): string[] {
  return selected.includes(id) ? selected.filter((other) => other !== id) : [...selected, id];
}

/** The layer panel's rows, top to bottom: front first, a group's children right under it. */
export function layerRows(siblings: readonly DesignNode[]): string[] {
  return [...siblings].reverse().flatMap((node) => [node.id, ...(node.type === "group" ? layerRows(node.children) : [])]);
}

/** How a layer row click changes the selection: plain, Cmd/Ctrl (toggle) or Shift (range from the anchor). */
export type LayerClick = "replace" | "toggle" | "range";

/**
 * A layer row click, as in Finder and Figma. "replace" and "toggle" move the anchor to the row; "range" selects the
 * rows from the anchor to the clicked one in panel order and keeps the anchor (with no anchor it acts as "replace").
 */
export function layerClickSelection(
  rows: readonly string[],
  selected: readonly string[],
  anchor: string | null,
  id: string,
  click: LayerClick,
): { selected: string[]; anchor: string } {
  if (click === "range" && anchor !== null) {
    const from = rows.indexOf(anchor);
    const to = rows.indexOf(id);
    if (from >= 0 && to >= 0) return { selected: rows.slice(Math.min(from, to), Math.max(from, to) + 1), anchor };
  }
  return { selected: click === "toggle" ? toggleSelection(selected, id) : [id], anchor: id };
}

export function selectionBounds(items: Array<{ node: DesignNode; ancestors: DesignNode[] }>): Box | null {
  return unionBoxes(items.map(({ node, ancestors }) => frameBox(node, ancestors)));
}

/** Visible, unlocked top-level nodes whose box touches `area` (frame space); a group counts as one. */
export function marqueeHits(frame: Frame, area: Box): string[] {
  return frame.children
    .filter((node) => node.visible && !node.locked)
    .filter((node) => {
      const box = frameBox(node, []);
      return box.minX <= area.maxX && box.maxX >= area.minX && box.minY <= area.maxY && box.maxY >= area.minY;
    })
    .map((node) => node.id);
}

/**
 * Where a layer dragged onto a sibling's row goes, as the index `reorderNodes` takes (siblings without the
 * dragged node, back to front). The panel lists front first, so "above" a row is in front of that node.
 * null when the drop would leave the order as it is.
 */
export function layerDropIndex(
  siblings: Array<{ id: string }>,
  draggedId: string,
  targetId: string,
  place: "above" | "below",
): number | null {
  const from = siblings.findIndex((node) => node.id === draggedId);
  const remaining = siblings.filter((node) => node.id !== draggedId);
  const target = remaining.findIndex((node) => node.id === targetId);
  if (from < 0 || target < 0) return null;
  const index = place === "above" ? target + 1 : target;
  return index === from ? null : index;
}
