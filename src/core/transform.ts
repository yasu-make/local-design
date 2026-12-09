import { pathDBounds } from "./path-shape.js";
import { firstChildIsMask } from "./group-mask.js";
import { textInkBox } from "./text-layout.js";
import type { DesignNode } from "./types.js";

/** SVG-style 2D affine: x' = a*x + c*y + e, y' = b*x + d*y + f */
export interface Affine {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
}

const IDENTITY: Affine = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };

export function multiply(m1: Affine, m2: Affine): Affine {
  return {
    a: m1.a * m2.a + m1.c * m2.b,
    b: m1.b * m2.a + m1.d * m2.b,
    c: m1.a * m2.c + m1.c * m2.d,
    d: m1.b * m2.c + m1.d * m2.d,
    e: m1.a * m2.e + m1.c * m2.f + m1.e,
    f: m1.b * m2.e + m1.d * m2.f + m1.f,
  };
}

function translate(tx: number, ty: number): Affine {
  return { a: 1, b: 0, c: 0, d: 1, e: tx, f: ty };
}

function rotate(deg: number): Affine {
  const rad = (deg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return { a: cos, b: sin, c: -sin, d: cos, e: 0, f: 0 };
}

function scale(sx: number, sy: number): Affine {
  return { a: sx, b: 0, c: 0, d: sy, e: 0, f: 0 };
}

function rotateAround(deg: number, cx: number, cy: number): Affine {
  if (!deg) return IDENTITY;
  return multiply(translate(cx, cy), multiply(rotate(deg), translate(-cx, -cy)));
}

function scaleAround(sx: number, sy: number, cx: number, cy: number): Affine {
  if (sx === 1 && sy === 1) return IDENTITY;
  return multiply(translate(cx, cy), multiply(scale(sx, sy), translate(-cx, -cy)));
}

export function apply(m: Affine, x: number, y: number): { x: number; y: number } {
  return { x: m.a * x + m.c * y + m.e, y: m.b * x + m.d * y + m.f };
}

export function invert(m: Affine): Affine {
  const det = m.a * m.d - m.b * m.c;
  if (!det) return IDENTITY;
  const ia = m.d / det;
  const ib = -m.b / det;
  const ic = -m.c / det;
  const id = m.a / det;
  return {
    a: ia,
    b: ib,
    c: ic,
    d: id,
    e: -(ia * m.e + ic * m.f),
    f: -(ib * m.e + id * m.f),
  };
}

/** Apply only the linear part (for mouse deltas). */
export function applyLinear(m: Affine, dx: number, dy: number): { x: number; y: number } {
  return { x: m.a * dx + m.c * dy, y: m.b * dx + m.d * dy };
}

/** Content box in the node's local space (before the node's own x/y). */
export function localContentBox(node: DesignNode): { minX: number; minY: number; maxX: number; maxY: number } {
  if (node.type === "path") {
    const bounds = pathDBounds(node.d);
    if (bounds) {
      return {
        minX: bounds.x,
        minY: bounds.y,
        maxX: bounds.x + bounds.width,
        maxY: bounds.y + bounds.height,
      };
    }
  }
  if (node.type === "text") return textInkBox(node);
  if (node.type === "line") {
    return {
      minX: Math.min(node.x1, node.x2),
      minY: Math.min(node.y1, node.y2),
      maxX: Math.max(node.x1, node.x2),
      maxY: Math.max(node.y1, node.y2),
    };
  }
  if (node.type === "group") {
    const kids = node.children.filter((child) => child.visible);
    if (kids.length > 0) {
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const child of kids) {
        const box = localContentBox(child);
        minX = Math.min(minX, child.x + box.minX);
        minY = Math.min(minY, child.y + box.minY);
        maxX = Math.max(maxX, child.x + box.maxX);
        maxY = Math.max(maxY, child.y + box.maxY);
      }
      return { minX, minY, maxX, maxY };
    }
  }
  return { minX: 0, minY: 0, maxX: node.width, maxY: node.height };
}

export function nodePivot(node: DesignNode): { x: number; y: number } {
  if (node.pivotX !== undefined && node.pivotY !== undefined) {
    return { x: node.pivotX, y: node.pivotY };
  }
  const box = localContentBox(node);
  return { x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 };
}

export type Box = { minX: number; minY: number; maxX: number; maxY: number };

export function transformBox(box: Box, matrix: Affine): Box {
  const corners = [
    apply(matrix, box.minX, box.minY),
    apply(matrix, box.maxX, box.minY),
    apply(matrix, box.maxX, box.maxY),
    apply(matrix, box.minX, box.maxY),
  ];
  return {
    minX: Math.min(...corners.map((p) => p.x)),
    minY: Math.min(...corners.map((p) => p.y)),
    maxX: Math.max(...corners.map((p) => p.x)),
    maxY: Math.max(...corners.map((p) => p.y)),
  };
}

/** Visible ink box in the node's local space (clip hides overflow; no own x/y/rotation yet). */
export function drawnLocalBox(node: DesignNode): Box | null {
  if (!node.visible) return null;
  if (node.type === "group") {
    if (firstChildIsMask(node)) {
      return drawnBoxInParent(node.children[0]);
    }
    const kids = node.children.filter((child) => child.visible);
    if (kids.length === 0) return { minX: 0, minY: 0, maxX: node.width, maxY: node.height };
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const child of kids) {
      const box = drawnBoxInParent(child);
      if (!box) continue;
      minX = Math.min(minX, box.minX);
      minY = Math.min(minY, box.minY);
      maxX = Math.max(maxX, box.maxX);
      maxY = Math.max(maxY, box.maxY);
    }
    if (!Number.isFinite(minX)) return { minX: 0, minY: 0, maxX: node.width, maxY: node.height };
    return { minX, minY, maxX, maxY };
  }
  return localContentBox(node);
}

/** Visible ink box in parent space, after this node's translation, rotation, and scale. */
export function drawnBoxInParent(node: DesignNode): Box | null {
  const local = drawnLocalBox(node);
  if (!local) return null;
  return transformBox(local, nodeLocalMatrix(node));
}

export function nodeLocalMatrix(node: DesignNode): Affine {
  const { x: cx, y: cy } = nodePivot(node);
  const sx = node.scaleX ?? 1;
  const sy = node.scaleY ?? 1;
  return multiply(
    translate(node.x, node.y),
    multiply(rotateAround(node.rotation, cx, cy), scaleAround(sx, sy, cx, cy)),
  );
}

export function ancestorMatrix(ancestors: DesignNode[]): Affine {
  return ancestors.reduce((m, node) => multiply(m, nodeLocalMatrix(node)), IDENTITY);
}

/** Node local space to frame space. */
export function nodeFrameMatrix(node: DesignNode, ancestors: DesignNode[]): Affine {
  return multiply(ancestorMatrix(ancestors), nodeLocalMatrix(node));
}

function decomposeNodeTransform(
  m: Affine,
  width: number,
  height: number,
  pivot = { x: width / 2, y: height / 2 },
): { x: number; y: number; rotation: number; scaleX: number; scaleY: number } {
  const cx = pivot.x;
  const cy = pivot.y;
  const scaleX = Math.hypot(m.a, m.b) || 0;
  let scaleY = Math.hypot(m.c, m.d) || 0;
  const det = m.a * m.d - m.b * m.c;
  if (det < 0) scaleY = -scaleY;
  const rotation = (Math.atan2(m.b, m.a) * 180) / Math.PI;
  const lx = m.a * cx + m.c * cy;
  const ly = m.b * cx + m.d * cy;
  return {
    x: m.e + lx - cx,
    y: m.f + ly - cy,
    rotation,
    scaleX,
    scaleY,
  };
}

export function bakeGroupIntoChild(group: DesignNode, child: DesignNode): DesignNode {
  const m = multiply(nodeLocalMatrix(group), nodeLocalMatrix(child));
  const baked = decomposeNodeTransform(m, child.width, child.height, nodePivot(child));
  return {
    ...child,
    x: baked.x,
    y: baked.y,
    rotation: baked.rotation,
    scaleX: baked.scaleX,
    scaleY: baked.scaleY,
  };
}
