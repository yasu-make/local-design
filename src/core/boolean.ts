import paper from "paper";
import { hasPaint } from "./paint.js";
import { createId } from "./ids.js";
import { nodeLocalPathD } from "./path-shape.js";
import type { BooleanOp, DesignNode, PathNode, StrokeLineCap, StrokeLineJoin } from "./types.js";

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

function nodeCenter(node: DesignNode): paper.Point {
  const s = getScope();
  return new s.Point(node.x + node.width / 2, node.y + node.height / 2);
}

function pathItemFromNode(node: DesignNode, forSilhouette = false): paper.PathItem | null {
  const s = getScope();
  if (node.type === "group") {
    const kids = node.children.filter((child) => child.visible);
    if (kids.length === 0) return null;
    if (node.clip && kids.length > 0) {
      const mask = pathItemFromNode(kids[0], forSilhouette);
      const rest = kids
        .slice(1)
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
      applyNodeTransform(clipped, node);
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
    applyNodeTransform(combined, node);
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
  applyNodeTransform(item, node);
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
  const center = nodeCenter(node);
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

export function booleanPathData(nodes: DesignNode[], op: BooleanOp): { d: string; x: number; y: number; width: number; height: number } {
  const items = nodes.map((node) => {
    const item = pathItemFromNode(node, false);
    if (!item) throw new Error(`Cannot use ${node.type} node ${node.id} in a boolean operation`);
    return item;
  });
  return itemToGeometry(combine(items, op));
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
    ch: node.type === "group" ? node.children.map(walk) : undefined,
  });
  return JSON.stringify(nodes.map(walk));
}

const silhouetteCache = new Map<string, { d: string; x: number; y: number; width: number; height: number } | null>();

function silhouetteItem(nodes: DesignNode[], clip: boolean): paper.PathItem | null {
  const visible = nodes.filter((node) => node.visible);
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

/** Filled ring just outside the union silhouette (and around holes). */
export function exteriorRingPathData(
  nodes: DesignNode[],
  strokeWidth: number,
  join: StrokeLineJoin = "round",
  cap: StrokeLineCap = "round",
  clip = false,
): { d: string; x: number; y: number; width: number; height: number } | null {
  if (strokeWidth <= 0) return null;
  const sil = silhouetteItem(nodes, clip);
  if (!sil) return null;
  try {
    const ribbon = sil.outline({ width: strokeWidth * 2, join, cap, insert: false });
    const ring = ribbon.subtract(sil);
    sil.remove();
    ribbon.remove();
    return itemToGeometry(ring);
  } catch {
    sil.remove();
    return null;
  }
}

export function pathDBounds(d: string): { x: number; y: number; width: number; height: number } | null {
  const s = getScope();
  const item = new s.CompoundPath(d);
  const use = item.isEmpty() ? new s.Path(d) : item;
  if (item !== use) item.remove();
  if (use.isEmpty()) {
    use.remove();
    return null;
  }
  const b = use.bounds;
  use.remove();
  return { x: b.x, y: b.y, width: Math.max(1, b.width), height: Math.max(1, b.height) };
}

export function pathNodeFromBoolean(
  nodes: DesignNode[],
  op: BooleanOp,
  appearance: Pick<
    PathNode,
    "fill" | "stroke" | "strokeWidth" | "strokeAlign" | "strokeLineJoin" | "strokeLineCap" | "effects" | "opacity"
  >,
): PathNode {
  const geometry = booleanPathData(nodes, op);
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
