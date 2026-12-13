import { findNodeLocation } from "../core/document";
import type { Box } from "../core/transform";
import type { DesignDocument, Frame } from "../core/types";
import { frameBox, selectionBounds } from "./selection";

export interface Guide {
  axis: "x" | "y";
  at: number;
  from: number;
  to: number;
}

/** Cache transformed edges at press time. A nested selection snaps to siblings in frame space. */
export function snapTargets(doc: DesignDocument, frame: Frame, ids: string[]) {
  const items = ids.flatMap(id => findNodeLocation(doc, id) ?? []);
  const bounds = selectionBounds(items);
  const targets: Box[] = [{ minX: 0, minY: 0, maxX: frame.width, maxY: frame.height }];
  const ancestors = items[0]?.ancestors ?? [];
  const parent = ancestors.at(-1);
  if (items.every(item => item.ancestors.at(-1)?.id === parent?.id)) {
    const siblings = parent?.type === "group" ? parent.children : frame.children;
    for (const node of siblings) {
      if (node.visible && !ids.includes(node.id)) targets.push(frameBox(node, ancestors));
    }
  }
  return { bounds, targets };
}

function anchors(min: number, max: number) {
  return [min, (min + max) / 2, max];
}

export function snapMove(
  { bounds, targets }: ReturnType<typeof snapTargets>, dx: number, dy: number,
  zoom: number, lock: "x" | "y" | null,
) {
  const guides: Guide[] = [];
  if (!bounds) return { dx, dy, guides };
  for (const axis of ["x", "y"] as const) {
    if (lock && lock !== axis) continue;
    const x = axis === "x";
    const delta = x ? dx : dy;
    const lo = x ? "minX" : "minY";
    const hi = x ? "maxX" : "maxY";
    const moving = anchors(bounds[lo] + delta, bounds[hi] + delta);
    let best: { distance: number; at: number; target: Box } | undefined;
    for (const target of targets) {
      for (const at of anchors(target[lo], target[hi])) {
        for (const pos of moving) {
          const distance = at - pos;
          if (delta === 0 && distance !== 0) continue;
          if (Math.abs(distance) * zoom <= 4 && (!best || Math.abs(distance) < Math.abs(best.distance))) {
            best = { distance, at, target };
          }
        }
      }
    }
    if (!best) continue;
    if (x) dx += best.distance;
    else dy += best.distance;
    const { at, target } = best;
    guides.push({ axis, at,
      from: x ? Math.min(target.minY, bounds.minY + dy) : Math.min(target.minX, bounds.minX + dx),
      to: x ? Math.max(target.maxY, bounds.maxY + dy) : Math.max(target.maxX, bounds.maxX + dx),
    });
  }
  return { dx, dy, guides };
}
