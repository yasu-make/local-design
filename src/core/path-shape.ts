import type { DesignNode } from "./types.js";

export function rectToPathD(width: number, height: number, cornerRadius = 0): string {
  if (cornerRadius <= 0) {
    return `M 0 0 H ${width} V ${height} H 0 Z`;
  }
  const r = Math.min(cornerRadius, width / 2, height / 2);
  return `M ${r} 0 H ${width - r} A ${r} ${r} 0 0 1 ${width} ${r} V ${height - r} A ${r} ${r} 0 0 1 ${width - r} ${height} H ${r} A ${r} ${r} 0 0 1 0 ${height - r} V ${r} A ${r} ${r} 0 0 1 ${r} 0 Z`;
}

export function ellipseToPathD(width: number, height: number): string {
  const rx = width / 2;
  const ry = height / 2;
  return `M ${rx} 0 A ${rx} ${ry} 0 1 1 ${rx} ${height} A ${rx} ${ry} 0 1 1 ${rx} 0 Z`;
}

export function lineToPathD(x1: number, y1: number, x2: number, y2: number): string {
  return `M ${x1} ${y1} L ${x2} ${y2}`;
}

export function nodeLocalPathD(node: DesignNode): string | null {
  switch (node.type) {
    case "rect":
      return rectToPathD(node.width, node.height, node.cornerRadius);
    case "ellipse":
      return ellipseToPathD(node.width, node.height);
    case "path":
      return node.d;
    case "line":
      return lineToPathD(node.x1, node.y1, node.x2, node.y2);
    default:
      return null;
  }
}

export function clipElementForNode(node: DesignNode, extraAttrs = ""): string {
  switch (node.type) {
    case "rect":
      return `<rect x="0" y="0" width="${node.width}" height="${node.height}"${node.cornerRadius ? ` rx="${node.cornerRadius}"` : ""}${extraAttrs}/>`;
    case "ellipse":
      return `<ellipse cx="${node.width / 2}" cy="${node.height / 2}" rx="${node.width / 2}" ry="${node.height / 2}"${extraAttrs}/>`;
    case "path":
      return `<path d="${escapeXml(node.d)}" fill-rule="evenodd"${extraAttrs}/>`;
    case "line":
      return `<path d="${escapeXml(lineToPathD(node.x1, node.y1, node.x2, node.y2))}"${extraAttrs}/>`;
    default: {
      const d = nodeLocalPathD(node);
      return d ? `<path d="${escapeXml(d)}" fill-rule="evenodd"${extraAttrs}/>` : "";
    }
  }
}

/** clipPath-safe shape with transform on the element (no <g>). */
export function clipPathShape(node: DesignNode, transform: string): string {
  const t = transform ? ` transform="${transform}"` : "";
  const el = clipElementForNode(node, t);
  if (el) return el;
  return `<rect x="0" y="0" width="${node.width}" height="${node.height}"${t}/>`;
}

function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}
