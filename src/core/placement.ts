import type { z } from "zod";
import { findNodeLocation, updateNodes } from "./document.js";
import { placementError, xPlacementSchema, yPlacementSchema, type Axis } from "./schema.js";
import { drawnBoxInParent, drawnLocalBox, type Box } from "./transform.js";
import type { DesignDocument, DesignNode, XPlacement, YPlacement } from "./types.js";

type Anchor = "start" | "center" | "end" | "after" | "before";

/** One x or y constraint on one node, resolved after text is measured. */
export interface Placement {
  id: string;
  axis: Axis;
  anchor: Anchor;
  ref: string;
  /** below/above gap, or the inset from the parent edge for start/end. */
  gap: number;
}

/** Parent box in the parent's space: frame bounds, or a group's drawn box (as align_nodes uses). */
export function parentBoxOf(doc: DesignDocument, id: string): Box {
  const location = findNodeLocation(doc, id);
  if (!location) throw new Error(`Node not found: ${id}`);
  if (!Array.isArray(location.parent)) return { minX: 0, minY: 0, maxX: location.parent.width, maxY: location.parent.height };
  const group = location.ancestors[location.ancestors.length - 1];
  return drawnLocalBox(group) ?? { minX: 0, minY: 0, maxX: group.width, maxY: group.height };
}

function parse<T>(axis: Axis, schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new Error(placementError(axis, value));
  return parsed.data;
}

type Anchored = { anchor: Anchor; ref: string; gap: number };

/** Align an edge to a ref, or inset it `ref` px from the same parent edge. */
function edge(anchor: "start" | "end", ref: string | number): Anchored {
  return typeof ref === "number" ? { anchor, ref: "parent", gap: ref } : { anchor, ref, gap: 0 };
}

function xAnchor(value: XPlacement): Anchored {
  if ("center" in value) return { anchor: "center", ref: value.center, gap: 0 };
  if ("left" in value) return edge("start", value.left);
  return edge("end", value.right);
}

function yAnchor(value: YPlacement): Anchored {
  if ("middle" in value) return { anchor: "center", ref: value.middle, gap: 0 };
  if ("top" in value) return edge("start", value.top);
  if ("bottom" in value) return edge("end", value.bottom);
  if ("below" in value) return { anchor: "after", ref: value.below, gap: value.gap };
  return { anchor: "before", ref: value.above, gap: value.gap };
}

/** Placements resolve only on top-level add_nodes entries; nested children take numbers. */
export function rejectNestedPlacements(children: ReadonlyArray<{ x?: unknown; y?: unknown; children?: unknown }> = []): void {
  for (const child of children) {
    if (typeof child.x === "object" || typeof child.y === "object") {
      throw new Error("x/y placements work on top-level add_nodes entries only; use numbers inside children");
    }
    rejectNestedPlacements(child.children as typeof children | undefined);
  }
}

/**
 * Split constrained x/y out of an input or patch. Numbers stay; objects become placements
 * for `resolvePlacements` once the node exists (and its text is measured).
 */
export function splitPlacements<T extends { x?: unknown; y?: unknown }>(
  input: T,
): { rest: Omit<T, "x" | "y"> & { x?: number; y?: number }; placements: (id: string) => Placement[] } {
  const { x, y, ...rest } = input;
  const out: Omit<T, "x" | "y"> & { x?: number; y?: number } = rest;
  const found: Array<Omit<Placement, "id">> = [];
  if (x !== null && typeof x === "object") found.push({ axis: "x", ...xAnchor(parse("x", xPlacementSchema, x) as XPlacement) });
  else if (x !== undefined) out.x = x as number;
  if (y !== null && typeof y === "object") found.push({ axis: "y", ...yAnchor(parse("y", yPlacementSchema, y) as YPlacement) });
  else if (y !== undefined) out.y = y as number;
  return { rest: out, placements: (id) => found.map((item) => ({ id, ...item })) };
}

/** A sibling by id, else by name; a name shared by several siblings must pick one created in this call. */
function siblingId(doc: DesignDocument, placement: Placement, fresh: Set<string>): string {
  const location = findNodeLocation(doc, placement.id)!;
  const siblings = Array.isArray(location.parent) ? location.parent : location.parent.children;
  const others = siblings.filter((node) => node.id !== placement.id);
  const byId = others.find((node) => node.id === placement.ref);
  if (byId) return byId.id;
  let named = others.filter((node) => node.name === placement.ref);
  if (named.length > 1) named = named.filter((node) => fresh.has(node.id));
  if (named.length === 1) return named[0].id;
  const names = others.map((node) => node.name).slice(0, 8).join(", ");
  const why = named.length === 0 ? `no sibling has that name or id (siblings: ${names || "none"})` : "several siblings share that name; use an id";
  throw new Error(`Cannot place ${placement.id} ${placement.axis} relative to "${placement.ref}": ${why}`);
}

function inkBox(node: DesignNode): Box {
  const box = drawnBoxInParent(node);
  if (!box) throw new Error(`Node is hidden and has no box: ${node.id}`);
  return box;
}

function delta(placement: Placement, box: Box, target: Box): number {
  const [min, max] = placement.axis === "x" ? (["minX", "maxX"] as const) : (["minY", "maxY"] as const);
  switch (placement.anchor) {
    case "start":
      return target[min] + placement.gap - box[min];
    case "center":
      return (target[min] + target[max]) / 2 - (box[min] + box[max]) / 2;
    case "end":
      return target[max] - placement.gap - box[max];
    case "after":
      return target[max] + placement.gap - box[min];
    case "before":
      return target[min] - placement.gap - box[max];
  }
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

type Resolved = { placement: Placement; refId: string | null };

/** Move a batch of independent placements in one update, measured against `doc`. */
function moveAll(doc: DesignDocument, batch: Resolved[]): DesignDocument {
  return updateNodes(
    doc,
    batch.map(({ placement, refId }) => {
      const node = findNodeLocation(doc, placement.id)!.node;
      const target = refId === null ? parentBoxOf(doc, placement.id) : inkBox(findNodeLocation(doc, refId)!.node);
      const move = delta(placement, inkBox(node), target);
      return { id: node.id, patch: { [placement.axis]: round2(node[placement.axis] + move) } };
    }),
  );
}

/**
 * Move nodes so their drawn boxes meet their placements. Parent placements go first, then sibling
 * placements in dependency order (a node placed relative to another waits until that one is placed
 * on the same axis). Cycles error. `fresh` holds ids created in this call, preferred for names.
 */
export function resolvePlacements(doc: DesignDocument, placements: Placement[], fresh: Set<string> = new Set()): DesignDocument {
  const resolved: Resolved[] = placements.map((placement) => ({
    placement,
    refId: placement.ref === "parent" ? null : siblingId(doc, placement, fresh),
  }));
  const parents = resolved.filter((item) => item.refId === null);
  let next = parents.length ? moveAll(doc, parents) : doc;
  const key = (id: string, axis: Axis) => `${id}.${axis}`;
  let todo = resolved.filter((item) => item.refId !== null);
  const pending = new Set(todo.map(({ placement }) => key(placement.id, placement.axis)));
  while (todo.length) {
    const ready = new Set(todo.filter(({ placement, refId }) => !pending.has(key(refId!, placement.axis))));
    if (ready.size === 0) {
      const chain = todo.map(({ placement }) => `${placement.id}.${placement.axis} -> ${placement.ref}`);
      throw new Error(`Placement cycle: ${chain.join(", ")}`);
    }
    next = moveAll(next, [...ready]);
    for (const { placement } of ready) pending.delete(key(placement.id, placement.axis));
    todo = todo.filter((item) => !ready.has(item));
  }
  return next;
}
