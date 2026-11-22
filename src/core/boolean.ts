import paper from "paper";
import { createId } from "./ids.js";
import { nodeLocalPathD } from "./path-shape.js";
import type { BooleanOp, DesignNode, PathNode } from "./types.js";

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

function pathItemFromNode(node: DesignNode): paper.PathItem | null {
  const s = getScope();
  if (node.type === "group") {
    const parts = node.children
      .filter((child) => child.visible)
      .map((child) => pathItemFromNode(child))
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
  const item = new s.CompoundPath(d);
  if (item.isEmpty()) {
    item.remove();
    const simple = new s.Path(d);
    if (simple.isEmpty()) {
      simple.remove();
      return null;
    }
    applyNodeTransform(simple, node);
    return simple;
  }
  applyNodeTransform(item, node);
  return item;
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

export function booleanPathData(nodes: DesignNode[], op: BooleanOp): { d: string; x: number; y: number; width: number; height: number } {
  const items = nodes.map((node) => {
    const item = pathItemFromNode(node);
    if (!item) throw new Error(`Cannot use ${node.type} node ${node.id} in a boolean operation`);
    return item;
  });
  const result = combine(items, op);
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

export function unionSilhouettePathData(nodes: DesignNode[]): { d: string; x: number; y: number; width: number; height: number } | null {
  const visible = nodes.filter((node) => node.visible);
  if (visible.length === 0) return null;
  try {
    return booleanPathData(visible, "union");
  } catch {
    return null;
  }
}

export function pathNodeFromBoolean(
  nodes: DesignNode[],
  op: BooleanOp,
  appearance: Pick<PathNode, "fill" | "stroke" | "strokeWidth" | "strokeAlign" | "strokeLineJoin" | "strokeLineCap" | "effects">,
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
    opacity: 1,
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
