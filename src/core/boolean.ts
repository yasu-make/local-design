import paper from "paper";
import { hasPaint } from "./paint.js";
import { createId } from "./ids.js";
import { nodeLocalPathD } from "./path-shape.js";
import type { BooleanOp, DesignNode, PathNode, StrokeLineCap, StrokeLineJoin } from "./types.js";
import { nodePivot } from "./transform.js";

export function isStructuralNode(node: DesignNode): boolean {
  if (!node.visible) return false;
  if (node.seam === false) return false;
  if (node.role === "decor") return false;
  return true;
}

let scope: paper.PaperScope | null = null;

function getScope(): paper.PaperScope {
  if (!scope) {
    scope = new paper.PaperScope();
    if (typeof document !== "undefined") {
      const canvas = document.createElement("canvas");
      canvas.width = 1;
      canvas.height = 1;
      scope.setup(canvas);
    } else {
      scope.setup(new scope.Size(1, 1));
    }
  }
  scope.activate();
  return scope;
}

function pathItemFromNode(node: DesignNode, forSilhouette = false, local = false): paper.PathItem | null {
  const s = getScope();
  if (node.type === "group") {
    const kids = node.children.filter((child) =>
      forSilhouette && !node.clip ? isStructuralNode(child) : child.visible,
    );
    if (kids.length === 0) return null;
    if (node.clip && kids.length > 0) {
      const mask = pathItemFromNode(kids[0], forSilhouette);
      const rest = (forSilhouette ? kids.slice(1).filter(isStructuralNode) : kids.slice(1))
        .map((child) => pathItemFromNode(child, forSilhouette))
        .filter((item): item is paper.PathItem => Boolean(item));
      if (!mask || rest.length === 0) {
        mask?.remove();
        for (const item of rest) item.remove();
        return null;
      }
      let combined: paper.PathItem = rest[0];
      for (const part of rest.slice(1)) {
        const next = combined.unite(part);
        combined.remove();
        part.remove();
        combined = next;
      }
      const clipped = combined.intersect(mask);
      combined.remove();
      mask.remove();
      if (!local) applyNodeTransform(clipped, node);
      return clipped;
    }
    const parts = kids
      .map((child) => pathItemFromNode(child, forSilhouette))
      .filter((item): item is paper.PathItem => Boolean(item));
    if (parts.length === 0) return null;
    let combined: paper.PathItem = parts[0];
    for (const part of parts.slice(1)) {
      const next = combined.unite(part);
      combined.remove();
      part.remove();
      combined = next;
    }
    if (!local) applyNodeTransform(combined, node);
    return combined;
  }
  const d = nodeLocalPathD(node);
  if (!d) return null;
  let item: paper.PathItem = new s.CompoundPath(d);
  if (item.isEmpty()) {
    item.remove();
    item = new s.Path(d);
    if (item.isEmpty()) {
      item.remove();
      return null;
    }
  }
  if (!local) applyNodeTransform(item, node);
  if (forSilhouette) item = expandStrokeOnly(item, node);
  return item;
}

function expandStrokeOnly(item: paper.PathItem, node: DesignNode): paper.PathItem {
  const stroke = "stroke" in node ? node.stroke : null;
  const fill = "fill" in node ? node.fill : null;
  const width = "strokeWidth" in node ? node.strokeWidth : 0;
  if (!hasPaint(stroke) || width <= 0 || hasPaint(fill)) return item;
  try {
    const outlined = item.outline({
      width,
      join: node.strokeLineJoin ?? "round",
      cap: node.strokeLineCap ?? "round",
      insert: false,
    });
    item.remove();
    return outlined;
  } catch {
    return item;
  }
}

function applyNodeTransform(item: paper.PathItem, node: DesignNode): void {
  item.translate(new (getScope().Point)(node.x, node.y));
  const pivot = nodePivot(node);
  const center = new (getScope().Point)(node.x + pivot.x, node.y + pivot.y);
  if (node.rotation) item.rotate(node.rotation, center);
  const sx = node.scaleX ?? 1;
  const sy = node.scaleY ?? 1;
  if (sx !== 1 || sy !== 1) item.scale(sx, sy, center);
}

function combine(items: paper.PathItem[], op: BooleanOp): paper.PathItem {
  if (items.length === 0) throw new Error("Boolean operation needs at least one shape");
  let result = items[0];
  for (const item of items.slice(1)) {
    let next: paper.PathItem;
    switch (op) {
      case "union":
        next = result.unite(item);
        break;
      case "subtract":
        next = result.subtract(item);
        break;
      case "intersect":
        next = result.intersect(item);
        break;
      case "exclude":
        next = result.exclude(item);
        break;
      default: {
        const exhaustive: never = op;
        throw new Error(`Unknown boolean operation: ${String(exhaustive)}`);
      }
    }
    result.remove();
    item.remove();
    result = next;
  }
  return result;
}

function itemToGeometry(result: paper.PathItem): { d: string; x: number; y: number; width: number; height: number } {
  if (result.isEmpty()) {
    result.remove();
    throw new Error("Boolean operation produced an empty path");
  }
  const bounds = result.bounds;
  result.translate(new (getScope().Point)(-bounds.x, -bounds.y));
  const d = result.pathData;
  result.remove();
  return {
    d,
    x: bounds.x,
    y: bounds.y,
    width: Math.max(1, bounds.width),
    height: Math.max(1, bounds.height),
  };
}

function morph(item: paper.PathItem, radius: number, op: "dilate" | "erode"): paper.PathItem {
  const ring = item.outline({ width: radius * 2, join: "round", cap: "round", insert: false });
  const next = op === "dilate" ? item.unite(ring) : item.subtract(ring);
  item.remove();
  ring.remove();
  return next;
}

/** Close (inner) then open (outer) so both concave and convex corners round. */
function filletItem(item: paper.PathItem, radius: number): paper.PathItem {
  if (radius <= 0) return item;
  try {
    const closed = morph(morph(item, radius, "dilate"), radius, "erode");
    return morph(morph(closed, radius, "erode"), radius, "dilate");
  } catch {
    return item;
  }
}

export function booleanPathData(
  nodes: DesignNode[],
  op: BooleanOp,
  radius = 0,
): { d: string; x: number; y: number; width: number; height: number } {
  const items = nodes.map((node) => {
    const item = pathItemFromNode(node, false);
    if (!item) throw new Error(`Cannot use ${node.type} node ${node.id} in a boolean operation`);
    return item;
  });
  return itemToGeometry(filletItem(combine(items, op), radius));
}

function geometryKey(nodes: DesignNode[]): string {
  const walk = (node: DesignNode): unknown => ({
    t: node.type,
    x: node.x,
    y: node.y,
    w: node.width,
    h: node.height,
    r: node.rotation,
    sx: node.scaleX,
    sy: node.scaleY,
    v: node.visible,
    d: node.type === "path" ? node.d : undefined,
    cr: node.type === "rect" ? node.cornerRadius : undefined,
    ln: node.type === "line" ? [node.x1, node.y1, node.x2, node.y2] : undefined,
    st: "stroke" in node ? [node.stroke, node.strokeWidth, node.strokeLineJoin, node.strokeLineCap] : undefined,
    fl: "fill" in node ? node.fill : undefined,
    clip: node.type === "group" ? node.clip : undefined,
    seam: node.seam,
    role: node.role,
    ch: node.type === "group" ? node.children.map(walk) : undefined,
  });
  return JSON.stringify(nodes.map(walk));
}

const silhouetteCache = new Map<string, { d: string; x: number; y: number; width: number; height: number } | null>();

function silhouetteItem(nodes: DesignNode[], clip: boolean): paper.PathItem | null {
  const visible = clip
    ? nodes.filter((node, index) => node.visible && (index === 0 || isStructuralNode(node)))
    : nodes.filter(isStructuralNode);
  if (visible.length === 0) return null;
  if (clip) {
    return pathItemFromNode(
      {
        id: "silhouette-clip",
        name: "silhouette-clip",
        type: "group",
        x: 0,
        y: 0,
        width: 1,
        height: 1,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        opacity: 1,
        visible: true,
        locked: false,
        fill: null,
        stroke: null,
        strokeWidth: 0,
        strokeAlign: "center",
        strokeLineJoin: "miter",
        strokeLineCap: "butt",
        effects: [],
        outline: null,
        clip: true,
        children: visible,
      },
      true,
    );
  }
  const items = visible
    .map((node) => pathItemFromNode(node, true))
    .filter((item): item is paper.PathItem => Boolean(item));
  if (items.length === 0) return null;
  return combine(items, "union");
}

export function unionSilhouettePathData(
  nodes: DesignNode[],
  clip = false,
): { d: string; x: number; y: number; width: number; height: number } | null {
  const visible = nodes.filter((node) => node.visible);
  if (visible.length === 0) return null;
  const key = `${clip ? "c:" : ""}${geometryKey(visible)}`;
  if (silhouetteCache.has(key)) return silhouetteCache.get(key) ?? null;
  let result: { d: string; x: number; y: number; width: number; height: number } | null = null;
  try {
    const item = silhouetteItem(visible, clip);
    if (!item) result = null;
    else result = itemToGeometry(item);
  } catch {
    result = null;
  }
  if (silhouetteCache.size >= 48) {
    const first = silhouetteCache.keys().next().value;
    if (first !== undefined) silhouetteCache.delete(first);
  }
  silhouetteCache.set(key, result);
  return result;
}

/** Union of visible paints (including decor) in parent space. Used to hide covered seams. */
export function unionCoverPathData(
  nodes: DesignNode[],
): { d: string; x: number; y: number; width: number; height: number } | null {
  const visible = nodes.filter((node) => node.visible);
  if (visible.length === 0) return null;
  const items = visible
    .map((node) => pathItemFromNode(node, false))
    .filter((item): item is paper.PathItem => Boolean(item));
  if (items.length === 0) return null;
  try {
    return itemToGeometry(combine(items, "union"));
  } catch {
    for (const item of items) item.remove();
    return null;
  }
}

function collectPaths(item: paper.Item): paper.Path[] {
  if (item.className === "Path") return [item as paper.Path];
  const children = "children" in item ? [...((item as paper.CompoundPath).children ?? [])] : [];
  return children.flatMap((child) => collectPaths(child));
}

/** Drop reverse-wound holes so a ring becomes a solid disk. */
function fillHoles(item: paper.PathItem): paper.PathItem {
  try {
    const paths = collectPaths(item);
    if (paths.length === 0) return item;
    let dominant = paths[0];
    for (const path of paths) {
      if (Math.abs(path.area) > Math.abs(dominant.area)) dominant = path;
    }
    const sign = Math.sign(dominant.area) || 1;
    const keep = paths.filter((path) => Math.sign(path.area) === sign);
    if (keep.length === 0) return item;
    const clones = keep.map((path) => path.clone({ insert: false }) as paper.PathItem);
    item.remove();
    if (clones.length === 1) return clones[0];
    return combine(clones, "union");
  } catch {
    return item;
  }
}

/** Exterior fill in the node's local space (no holes). Used for outer glow. */
export function filledExteriorPathData(
  node: DesignNode,
): { d: string; x: number; y: number; width: number; height: number } | null {
  const item = pathItemFromNode(node, false, true);
  if (!item) return null;
  try {
    return itemToGeometry(fillHoles(item));
  } catch {
    item.remove();
    return null;
  }
}

export function dilatedPathData(
  node: DesignNode,
  amount: number,
): { d: string; x: number; y: number; width: number; height: number } | null {
  const item = pathItemFromNode(node, false);
  if (!item) return null;
  if (amount <= 0) {
    try {
      return itemToGeometry(item);
    } catch {
      item.remove();
      return null;
    }
  }
  try {
    const ring = item.outline({ width: amount * 2, join: "round", cap: "round", insert: false });
    const grown = item.unite(ring);
    item.remove();
    ring.remove();
    return itemToGeometry(grown);
  } catch {
    item.remove();
    return null;
  }
}

function ringAroundItem(
  sil: paper.PathItem,
  strokeWidth: number,
  join: StrokeLineJoin,
  cap: StrokeLineCap,
): paper.PathItem | null {
  try {
    const ribbon = sil.outline({ width: strokeWidth * 2, join, cap, insert: false });
    const ring = ribbon.subtract(sil);
    sil.remove();
    ribbon.remove();
    return ring;
  } catch {
    sil.remove();
    return null;
  }
}

function geometryFromRing(ring: paper.PathItem | null): {
  d: string;
  x: number;
  y: number;
  width: number;
  height: number;
} | null {
  if (!ring) return null;
  try {
    return itemToGeometry(ring);
  } catch {
    ring.remove();
    return null;
  }
}

function holeItems(sil: paper.PathItem): paper.PathItem[] {
  const s = getScope();
  if (!(sil instanceof s.CompoundPath) || sil.children.length < 2) return [];
  const parts = [...sil.children] as paper.Path[];
  parts.sort((a, b) => Math.abs(b.area) - Math.abs(a.area));
  return parts.slice(1).map((part) => part.clone());
}

function subtractItems(base: paper.PathItem, cutters: paper.PathItem[]): paper.PathItem {
  let result = base;
  for (const cutter of cutters) {
    try {
      const next = result.subtract(cutter);
      result.remove();
      cutter.remove();
      result = next;
    } catch {
      cutter.remove();
    }
  }
  return result;
}

/**
 * Filled ring just outside each structural child's silhouette (and around that
 * child's holes). Other children's holes are punched out of a ring so one loop
 * cannot paint into another loop's opening.
 */
export function exteriorRingPathData(
  nodes: DesignNode[],
  strokeWidth: number,
  join: StrokeLineJoin = "round",
  cap: StrokeLineCap = "round",
  clip = false,
): Array<{ d: string; x: number; y: number; width: number; height: number }> {
  if (strokeWidth <= 0) return [];
  if (clip) {
    const sil = silhouetteItem(nodes, true);
    if (!sil) return [];
    const geom = geometryFromRing(ringAroundItem(sil, strokeWidth, join, cap));
    return geom ? [geom] : [];
  }
  const kids = nodes.filter(isStructuralNode);
  const sils = kids
    .map((kid) => pathItemFromNode(kid, true))
    .filter((item): item is paper.PathItem => Boolean(item));
  const holeSets = sils.map((sil) => holeItems(sil));
  const rings: Array<{ d: string; x: number; y: number; width: number; height: number }> = [];
  for (let index = 0; index < sils.length; index += 1) {
    const others = holeSets.flatMap((holes, holeIndex) => (holeIndex === index ? [] : holes.map((hole) => hole.clone())));
    let ring = ringAroundItem(sils[index], strokeWidth, join, cap);
    if (!ring) {
      for (const hole of others) hole.remove();
      continue;
    }
    if (others.length > 0) ring = subtractItems(ring, others);
    const geom = geometryFromRing(ring);
    if (geom) rings.push(geom);
  }
  for (const holes of holeSets) {
    for (const hole of holes) hole.remove();
  }
  return rings;
}

export { pathDBounds } from "./path-shape.js";

export function pathNodeFromBoolean(
  nodes: DesignNode[],
  op: BooleanOp,
  appearance: Pick<
    PathNode,
    "fill" | "stroke" | "strokeWidth" | "strokeAlign" | "strokeLineJoin" | "strokeLineCap" | "effects" | "opacity"
  >,
  radius = 0,
): PathNode {
  const geometry = booleanPathData(nodes, op, radius);
  return {
    id: createId("path"),
    name: op.charAt(0).toUpperCase() + op.slice(1),
    type: "path",
    x: geometry.x,
    y: geometry.y,
    width: geometry.width,
    height: geometry.height,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    opacity: appearance.opacity,
    visible: true,
    locked: false,
    d: geometry.d,
    fill: appearance.fill,
    stroke: appearance.stroke,
    strokeWidth: appearance.strokeWidth,
    strokeAlign: appearance.strokeAlign,
    strokeLineJoin: appearance.strokeLineJoin,
    strokeLineCap: appearance.strokeLineCap,
    effects: appearance.effects,
  };
}
