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
