import paper from "paper";
import type { ShapeSpec } from "./types.js";

/**
 * Comic shapes as path data in a width × height box (node-local, origin top-left).
 * A path node with `shape` regenerates `d` whenever the spec or its size changes.
 */

type Pt = [number, number];

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Deterministic PRNG (mulberry32) so jittered shapes are stable across saves. */
function random(seed: number): () => number {
  let a = seed >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function polygon(points: Pt[]): string {
  return `M ${points.map(([x, y]) => `${round2(x)} ${round2(y)}`).join(" L ")} Z`;
}

function onEllipse(cx: number, cy: number, rx: number, ry: number, deg: number, scale = 1): Pt {
  const rad = (deg * Math.PI) / 180;
  return [cx + Math.cos(rad) * rx * scale, cy + Math.sin(rad) * ry * scale];
}

/** Radial light rays from the center (wedges). spread 0–1 = share of each sector that is lit. */
function raysD(spec: Extract<ShapeSpec, { kind: "rays" }>, w: number, h: number): string {
  const count = Math.max(2, Math.round(spec.count ?? 16));
  const spread = Math.min(0.98, Math.max(0.02, spec.spread ?? 0.5));
  const inner = Math.max(0, spec.inner ?? 0);
  const rotation = spec.rotation ?? 0;
  const cx = w / 2;
  const cy = h / 2;
  const half = ((360 / count) * spread) / 2;
  const parts: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const a = rotation + (i * 360) / count - 90;
    // Outer edge reaches the box corners (scale √2 on the inscribed ellipse).
    const outerA = onEllipse(cx, cy, cx, cy, a - half, Math.SQRT2);
    const outerB = onEllipse(cx, cy, cx, cy, a + half, Math.SQRT2);
    if (inner > 0) {
      parts.push(polygon([onEllipse(cx, cy, cx, cy, a - half, inner), outerA, outerB, onEllipse(cx, cy, cx, cy, a + half, inner)]));
    } else {
      parts.push(polygon([[cx, cy], outerA, outerB]));
    }
  }
  return parts.join(" ");
}

/** 集中線: thin wedges from outside the box toward the center, stopping around an open middle. */
function speedLinesD(spec: Extract<ShapeSpec, { kind: "speedLines" }>, w: number, h: number): string {
  const count = Math.max(3, Math.round(spec.count ?? 72));
  const inner = Math.min(0.95, Math.max(0.05, spec.inner ?? 0.55));
  const jitter = Math.min(1, Math.max(0, spec.jitter ?? 0.35));
  const thickness = Math.max(0.5, spec.thickness ?? Math.min(w, h) * 0.02);
  const rand = random(spec.seed ?? 7);
  const cx = w / 2;
  const cy = h / 2;
  const parts: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const a = (i * 360) / count + (rand() - 0.5) * (360 / count) * 0.8;
    const reach = inner * (1 + jitter * (rand() * 0.9));
    const width = thickness * (0.5 + rand());
    const rad = (a * Math.PI) / 180;
    // Base sits beyond the corners; perpendicular offset gives the wedge its width.
    const base = onEllipse(cx, cy, cx, cy, a, Math.SQRT2 * 1.02);
    const nx = -Math.sin(rad) * (width / 2);
    const ny = Math.cos(rad) * (width / 2);
    const tip = onEllipse(cx, cy, cx, cy, a, reach);
    parts.push(polygon([[base[0] + nx, base[1] + ny], tip, [base[0] - nx, base[1] - ny]]));
  }
  return parts.join(" ");
}

/** Star-shaped explosion. inner 0–1 = valley radius; jitter roughens the spikes. */
function burstD(spec: Extract<ShapeSpec, { kind: "burst" }>, w: number, h: number): string {
  const points = Math.max(3, Math.round(spec.points ?? 12));
  const inner = Math.min(0.98, Math.max(0.05, spec.inner ?? 0.7));
  const jitter = Math.min(1, Math.max(0, spec.jitter ?? 0.2));
  const rand = random(spec.seed ?? 3);
  const rotation = spec.rotation ?? 0;
  const cx = w / 2;
  const cy = h / 2;
  const out: Pt[] = [];
  for (let i = 0; i < points * 2; i += 1) {
    const spike = i % 2 === 0;
    const step = 180 / points;
    const a = rotation - 90 + i * step + (rand() - 0.5) * step * jitter * 0.8;
    const r = spike ? 1 - rand() * jitter * 0.35 : inner * (1 - rand() * jitter * 0.25);
    out.push(onEllipse(cx, cy, cx, cy, a, r));
  }
  return polygon(out);
}

/** Four-point twinkle with concave sides. pinch 0–1: 0 = thin needles, 1 = a diamond. */
function sparkleD(spec: Extract<ShapeSpec, { kind: "sparkle" }>, w: number, h: number): string {
  const pinch = Math.min(1, Math.max(0, spec.pinch ?? 0.25));
  const cx = w / 2;
  const cy = h / 2;
  const qx = cx * pinch * 0.5;
  const qy = cy * pinch * 0.5;
  const r = (v: number) => round2(v);
  return [
    `M ${r(cx)} 0`,
    `Q ${r(cx + qx)} ${r(cy - qy)} ${r(w)} ${r(cy)}`,
    `Q ${r(cx + qx)} ${r(cy + qy)} ${r(cx)} ${r(h)}`,
    `Q ${r(cx - qx)} ${r(cy + qy)} 0 ${r(cy)}`,
    `Q ${r(cx - qx)} ${r(cy - qy)} ${r(cx)} 0 Z`,
  ].join(" ");
}

let scope: paper.PaperScope | null = null;

function getScope(): paper.PaperScope {
  if (!scope) {
    scope = new paper.PaperScope();
    scope.setup(new scope.Size(1, 1));
  }
  scope.activate();
  return scope;
}

/**
 * Speech bubble: ellipse (or rounded box) plus a tail to (tailX, tailY), merged into one outline
 * so a stroke runs around both. tailX/tailY are node-local and may sit outside the box.
 */
function bubbleD(spec: Extract<ShapeSpec, { kind: "bubble" }>, w: number, h: number): string {
  const s = getScope();
  const body =
    spec.body === "box"
      ? new s.Path.Rectangle({ point: [0, 0], size: [w, h], radius: Math.min(w, h) * (spec.radius ?? 0.25), insert: false })
      : new s.Path.Ellipse({ point: [0, 0], size: [w, h], insert: false });
  const tip: Pt = [spec.tailX ?? w * 0.2, spec.tailY ?? h * 1.35];
  const cx = w / 2;
  const cy = h / 2;
  const dx = tip[0] - cx;
  const dy = tip[1] - cy;
  const len = Math.hypot(dx, dy) || 1;
  const base = (spec.tailWidth ?? Math.min(w, h) * 0.22) / 2;
  const nx = (-dy / len) * base;
  const ny = (dx / len) * base;
  // Tail starts inside the body (60% toward the edge) so the union has no gap.
  const start: Pt = [cx + dx * 0.25, cy + dy * 0.25];
  const tail = new s.Path({
    segments: [
      [start[0] + nx, start[1] + ny],
      tip,
      [start[0] - nx, start[1] - ny],
    ],
    closed: true,
    insert: false,
  });
  const merged = body.unite(tail, { insert: false });
  const d = (merged as paper.PathItem).pathData;
  body.remove();
  tail.remove();
  merged.remove();
  return d;
}

export function shapePathD(spec: ShapeSpec, width: number, height: number): string {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  switch (spec.kind) {
    case "rays":
      return raysD(spec, w, h);
    case "speedLines":
      return speedLinesD(spec, w, h);
    case "burst":
      return burstD(spec, w, h);
    case "sparkle":
      return sparkleD(spec, w, h);
    case "bubble":
      return bubbleD(spec, w, h);
    default: {
      const exhaustive: never = spec;
      throw new Error(`Unknown shape kind: ${String((exhaustive as { kind?: string }).kind)}`);
    }
  }
}
