import paper from "paper";

/**
 * Variable-width stroke as filled outlines. Each subpath is sampled along its length; the
 * width at t (0 = start, 1 = end) interpolates `profile` linearly and multiplies strokeWidth.
 * Open subpaths become one polygon (round caps add half discs); closed ones become an
 * outer/inner pair filled even-odd.
 */

let scope: paper.PaperScope | null = null;

function getScope(): paper.PaperScope {
  if (!scope) {
    scope = new paper.PaperScope();
    scope.setup(new scope.Size(1, 1));
  }
  scope.activate();
  return scope;
}

export function profileAt(profile: number[], t: number): number {
  if (profile.length === 1) return profile[0];
  const pos = Math.min(1, Math.max(0, t)) * (profile.length - 1);
  const i = Math.min(profile.length - 2, Math.floor(pos));
  const f = pos - i;
  return profile[i] * (1 - f) + profile[i + 1] * f;
}

function fmt(points: Array<[number, number]>): string {
  return points.map(([x, y], index) => `${index === 0 ? "M" : "L"} ${Math.round(x * 100) / 100} ${Math.round(y * 100) / 100}`).join(" ");
}

function cap(center: paper.Point, normal: paper.Point, radius: number, forward: boolean): Array<[number, number]> {
  // Half disc from +normal to -normal around the tangent direction (outward at the end).
  const out: Array<[number, number]> = [];
  const steps = 8;
  const base = Math.atan2(normal.y, normal.x);
  for (let i = 1; i < steps; i += 1) {
    const a = base + (forward ? -1 : 1) * (Math.PI * i) / steps;
    out.push([center.x + Math.cos(a) * radius, center.y + Math.sin(a) * radius]);
  }
  return out;
}

export function widthProfileOutlines(
  d: string,
  strokeWidth: number,
  profile: number[],
  roundCaps = false,
): Array<{ d: string; rule: "nonzero" | "evenodd" }> {
  const s = getScope();
  const compound = new s.CompoundPath({ pathData: d, insert: false });
  const paths = (compound.children.length ? compound.children : [compound]) as paper.Path[];
  const out: Array<{ d: string; rule: "nonzero" | "evenodd" }> = [];
  for (const path of paths) {
    const length = path.length;
    if (!(length > 0)) continue;
    const samples = Math.max(16, Math.min(400, Math.ceil(length / 3)));
    const left: Array<[number, number]> = [];
    const right: Array<[number, number]> = [];
    let firstNormal: paper.Point | null = null;
    let lastNormal: paper.Point | null = null;
    for (let i = 0; i <= samples; i += 1) {
      const offset = path.closed && i === samples ? 0 : (length * i) / samples;
      const point = path.getPointAt(Math.min(offset, length));
      const normal = path.getNormalAt(Math.min(offset, length));
      if (!point || !normal) continue;
      const half = (strokeWidth * profileAt(profile, i / samples)) / 2;
      left.push([point.x + normal.x * half, point.y + normal.y * half]);
      right.push([point.x - normal.x * half, point.y - normal.y * half]);
      if (!firstNormal) firstNormal = normal;
      lastNormal = normal;
    }
    if (left.length < 2) continue;
    if (path.closed) {
      out.push({ d: `${fmt(left)} Z ${fmt(right.reverse())} Z`, rule: "evenodd" });
      continue;
    }
    const ring: Array<[number, number]> = [...left];
    if (roundCaps && lastNormal) {
      const end = path.getPointAt(length);
      ring.push(...cap(end, lastNormal, (strokeWidth * profileAt(profile, 1)) / 2, true));
    }
    ring.push(...right.reverse());
    if (roundCaps && firstNormal) {
      const start = path.getPointAt(0);
      ring.push(...cap(start, firstNormal.multiply(-1), (strokeWidth * profileAt(profile, 0)) / 2, true));
    }
    out.push({ d: `${fmt(ring)} Z`, rule: "nonzero" });
  }
  compound.remove();
  return out;
}
