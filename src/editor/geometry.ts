import type { DesignNode } from "../core/types";

export interface Point {
  x: number;
  y: number;
}

export function clientToFrame(event: { clientX: number; clientY: number }, frameEl: Element, zoom: number): Point {
  const rect = frameEl.getBoundingClientRect();
  return {
    x: (event.clientX - rect.left) / zoom,
    y: (event.clientY - rect.top) / zoom,
  };
}

export function boxFromPoints(a: Point, b: Point): { x: number; y: number; width: number; height: number } {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return {
    x,
    y,
    width: Math.max(1, Math.abs(b.x - a.x)),
    height: Math.max(1, Math.abs(b.y - a.y)),
  };
}

export function nodeCenter(node: DesignNode): Point {
  return { x: node.x + node.width / 2, y: node.y + node.height / 2 };
}

export function hashString(value: string): string {
  let hash = 0;
  for (let i = 0; i < value.length; i += 1) {
    hash = (hash * 31 + value.charCodeAt(i)) | 0;
  }
  return String(hash);
}

export interface PathVertex {
  x: number;
  y: number;
  handleOut?: Point | null;
}

export function pathVerticesToD(vertices: PathVertex[]): string {
  if (vertices.length === 0) return "";
  const parts = [`M ${vertices[0].x} ${vertices[0].y}`];
  for (let i = 1; i < vertices.length; i += 1) {
    const prev = vertices[i - 1];
    const curr = vertices[i];
    const c1 = prev.handleOut
      ? { x: prev.x + prev.handleOut.x, y: prev.y + prev.handleOut.y }
      : null;
    const c2 = curr.handleOut
      ? { x: curr.x - curr.handleOut.x, y: curr.y - curr.handleOut.y }
      : null;
    if (c1 && c2) {
      parts.push(`C ${c1.x} ${c1.y} ${c2.x} ${c2.y} ${curr.x} ${curr.y}`);
    } else if (c1) {
      parts.push(`Q ${c1.x} ${c1.y} ${curr.x} ${curr.y}`);
    } else if (c2) {
      parts.push(`Q ${c2.x} ${c2.y} ${curr.x} ${curr.y}`);
    } else {
      parts.push(`L ${curr.x} ${curr.y}`);
    }
  }
  return parts.join(" ");
}

export const PATH_CURVE_THRESHOLD = 8;
