import paper from "paper";
import { firstChildIsMask } from "./group-mask.js";
import { hasPaint } from "./paint.js";
import { createId } from "./ids.js";
import { nodeLocalPathD } from "./path-shape.js";
import type { BooleanOp, DesignNode, PathNode, StrokeLineCap, StrokeLineJoin } from "./types.js";
import { nodePivot } from "./transform.js";

/** Visible body that belongs in the outer outline. `seam: false` still counts. */
export function contributesToOutline(node: DesignNode): boolean {
  if (!node.visible) return false;
  if (node.role === "decor") return false;
  return true;
}

/** Outline contributor that also gets a seam stroke. */
export function contributesToSeam(node: DesignNode): boolean {
  if (!contributesToOutline(node)) return false;
  if (node.seam === false) return false;
  return true;
}

/** @deprecated use contributesToSeam — kept for seam drawing call sites */
export function isStructuralNode(node: DesignNode): boolean {
  return contributesToSeam(node);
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
      forSilhouette && !firstChildIsMask(node) ? contributesToOutline(child) : child.visible,
    );
    if (kids.length === 0) return null;
    if (firstChildIsMask(node) && kids.length > 0) {
      const mask = pathItemFromNode(kids[0], forSilhouette);
      const rest = (forSilhouette ? kids.slice(1).filter(contributesToOutline) : kids.slice(1))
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

function filletVertex(
  prev: paper.Point,
  curr: paper.Point,
  next: paper.Point,
  radius: number,
): { start: paper.Point; through: paper.Point; end: paper.Point } | null {
  const toPrev = prev.subtract(curr);
  const toNext = next.subtract(curr);
  const len1 = toPrev.length;
  const len2 = toNext.length;
  if (len1 < 1e-4 || len2 < 1e-4) return null;
  const u1 = toPrev.normalize();
  const u2 = toNext.normalize();
  const dot = Math.max(-1, Math.min(1, u1.x * u2.x + u1.y * u2.y));
  const phi = Math.acos(dot);
  if (phi < 0.04 || Math.PI - phi < 0.04) return null;
  const half = phi / 2;
  let dist = radius / Math.tan(half);
  const maxDist = Math.min(len1, len2) * 0.49;
  if (dist > maxDist) dist = maxDist;
  const actualR = dist * Math.tan(half);
  if (actualR < 0.25) return null;
  const start = curr.add(u1.multiply(dist));
  const end = curr.add(u2.multiply(dist));
  const bis = u1.add(u2);
  if (bis.length < 1e-6) return null;
  const center = curr.add(bis.normalize().multiply(actualR / Math.sin(half)));
  const towardVertex = curr.subtract(center);
  if (towardVertex.length < 1e-6) return null;
  const through = center.add(towardVertex.normalize().multiply(actualR));
  return { start, through, end };
}

function roundOnePath(source: paper.Path, radius: number): paper.Path {
  const s = getScope();
  const pts = source.segments.map((seg) => seg.point.clone());
  const n = pts.length;
  const closed = source.closed;
  if (n < 3 || radius <= 0) return source.clone({ insert: false }) as paper.Path;
  const corners = pts.map((curr, i) => {
    if (!closed && (i === 0 || i === n - 1)) return { point: curr };
    const prev = pts[(i - 1 + n) % n];
    const next = pts[(i + 1) % n];
    const fillet = filletVertex(prev, curr, next, radius);
    return fillet ?? { point: curr };
  });
  const path = new s.Path();
  path.closed = closed;
  const first = corners[0];
  if ("start" in first) path.moveTo(first.start);
  else path.moveTo(first.point);
  for (let i = 0; i < n; i += 1) {
    const corner = corners[i];
    if ("start" in corner) {
      if (i === 0 && closed) {
        path.arcTo(corner.through, corner.end);
      } else {
        path.lineTo(corner.start);
        path.arcTo(corner.through, corner.end);
      }
    } else if (i > 0 || !closed) {
      path.lineTo(corner.point);
    }
  }
  if (closed && "start" in first) {
    path.lineTo(first.start);
  }
  if (path.segments.length < 2) {
    path.remove();
    return source.clone({ insert: false }) as paper.Path;
  }
  return path;
}

/** Round each vertex. Then fit the result back to the original outer bounds. */
function filletItem(item: paper.PathItem, radius: number): paper.PathItem {
  if (radius <= 0) return item;
  const orig = item.bounds.clone();
  try {
    const paths = collectPaths(item);
    if (paths.length === 0) return item;
    const rounded = paths.map((path) => roundOnePath(path, radius));
    let result: paper.PathItem;
    if (item.className === "CompoundPath" || rounded.length > 1) {
      const s = getScope();
      const compound = new s.CompoundPath({ insert: false });
      for (const part of rounded) compound.addChild(part);
      result = compound;
    } else {
      result = rounded[0];
    }
    if (result.isEmpty()) {
      result.remove();
      return item;
    }
    const grown = result.bounds;
    if (grown.width > orig.width * 2.5 || grown.height > orig.height * 2.5) {
      result.remove();
      return item;
    }
    if (orig.width > 0.5 && orig.height > 0.5 && grown.width > 0.5 && grown.height > 0.5) {
      result.bounds = orig;
    }
    item.remove();
    return result;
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

const GEOMETRY_CACHE_LIMIT = 48;

/** Every field that can affect shape, minus image bytes and labels (cheap enough to stringify on each render). */
function fullGeometryKey(nodes: DesignNode[], extra: unknown[]): string {
  return JSON.stringify([extra, nodes], (key, value) => (key === "src" || key === "name" ? undefined : value));
}

/** Small insertion-ordered LRU for paper.js results; outlined groups rerender on every canvas update. */
function cachedGeometry<T>(cache: Map<string, T>, key: string, compute: () => T): T {
  const hit = cache.get(key);
  if (hit !== undefined || cache.has(key)) {
    cache.delete(key);
    cache.set(key, hit as T);
    return hit as T;
  }
  const value = compute();
  if (cache.size >= GEOMETRY_CACHE_LIMIT) {
    const first = cache.keys().next().value;
    if (first !== undefined) cache.delete(first);
  }
  cache.set(key, value);
  return value;
}

const coverCache = new Map<string, { d: string; x: number; y: number; width: number; height: number } | null>();
const ringCache = new Map<string, RingGeom[]>();

const silhouetteCache = new Map<string, { d: string; x: number; y: number; width: number; height: number } | null>();

function silhouetteItem(nodes: DesignNode[], clip: boolean): paper.PathItem | null {
  const visible = clip
    ? nodes.filter((node, index) => node.visible && (index === 0 || contributesToOutline(node)))
    : nodes.filter(contributesToOutline);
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
  return cachedGeometry(silhouetteCache, fullGeometryKey(visible, [clip]), () => {
    try {
      const item = silhouetteItem(visible, clip);
      return item ? itemToGeometry(item) : null;
    } catch {
      return null;
    }
  });
}

/** Union of visible paints (including decor) in parent space. Used to hide covered seams. */
export function unionCoverPathData(
  nodes: DesignNode[],
): { d: string; x: number; y: number; width: number; height: number } | null {
  const visible = nodes.filter((node) => node.visible);
  if (visible.length === 0) return null;
  return cachedGeometry(coverCache, fullGeometryKey(visible, []), () => {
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
  });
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

/** Exterior fill in the node's local space. `keepHoles` leaves subtractive loops (stars, rings). */
export function filledExteriorPathData(
  node: DesignNode,
  dilate = 0,
  keepHoles = false,
): { d: string; x: number; y: number; width: number; height: number } | null {
  const item = pathItemFromNode(node, false, true);
  if (!item) return null;
  try {
    let filled = keepHoles ? item : fillHoles(item);
    if (dilate > 0) {
      const ring = filled.outline({ width: dilate * 2, join: "round", cap: "round", insert: false });
      const grown = filled.unite(ring);
      filled.remove();
      ring.remove();
      filled = grown;
    }
    return itemToGeometry(filled);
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

function cloneItem(item: paper.PathItem): paper.PathItem {
  return item.clone({ insert: false }) as paper.PathItem;
}

type RingGeom = { d: string; x: number; y: number; width: number; height: number };

function ringsForChildren(
  nodes: DesignNode[],
  strokeWidth: number,
  join: StrokeLineJoin,
  cap: StrokeLineCap,
): RingGeom[] {
  const kids = nodes.filter(contributesToOutline);
  const sils = kids
    .map((kid) => pathItemFromNode(kid, true))
    .filter((item): item is paper.PathItem => Boolean(item));
  const siblings = sils.map((sil) => cloneItem(sil));
  const holeSets = sils.map((sil) => holeItems(sil));
  const rings: RingGeom[] = [];
  for (let index = 0; index < sils.length; index += 1) {
    const others = siblings.flatMap((item, siblingIndex) =>
      siblingIndex === index ? [] : [cloneItem(item)],
    );
    const othersHoles = holeSets.flatMap((holes, holeIndex) =>
      holeIndex === index ? [] : holes.map((hole) => hole.clone()),
    );
    let ring = ringAroundItem(sils[index], strokeWidth, join, cap);
    if (!ring) {
      for (const item of others) item.remove();
      for (const hole of othersHoles) hole.remove();
      continue;
    }
    if (others.length > 0) ring = subtractItems(ring, others);
    if (othersHoles.length > 0) ring = subtractItems(ring, othersHoles);
    const geom = geometryFromRing(ring);
    if (geom) rings.push(geom);
  }
  for (const item of siblings) item.remove();
  for (const holes of holeSets) {
    for (const hole of holes) hole.remove();
  }
  return rings;
}

/**
 * Filled ring just outside each outline contributor (same hole handling as
 * 81289cc). Other children's silhouettes are subtracted so overlapping
 * siblings cannot show an interior ring through translucent glass. Other
 * children's holes are punched so one loop cannot paint into another.
 */
export function exteriorRingPathData(
  nodes: DesignNode[],
  strokeWidth: number,
  join: StrokeLineJoin = "round",
  cap: StrokeLineCap = "round",
  clip = false,
): RingGeom[] {
  if (strokeWidth <= 0) return [];
  return cachedGeometry(ringCache, fullGeometryKey(nodes, [strokeWidth, join, cap, clip]), () => {
    if (clip) {
      const sil = silhouetteItem(nodes, true);
      if (!sil) return [];
      const geom = geometryFromRing(ringAroundItem(sil, strokeWidth, join, cap));
      return geom ? [geom] : [];
    }
    return ringsForChildren(nodes, strokeWidth, join, cap);
  });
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
