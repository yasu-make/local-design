import { DEFAULTS } from "../constants.js";
import { ancestorTransformAttr, requireFrame } from "./document.js";
import type { DesignDocument, DesignNode, Frame } from "./types.js";

export interface SvgRenderOptions {
  interactive?: boolean;
  transparent?: boolean;
  selectionOnly?: string[];
}

function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function attr(name: string, value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === "") return "";
  return ` ${name}="${escapeXml(String(value))}"`;
}

function paintAttrs(node: DesignNode): string {
  const fill = "fill" in node ? node.fill : null;
  const stroke = "stroke" in node ? node.stroke : null;
  const strokeWidth = "strokeWidth" in node ? node.strokeWidth : 0;
  return `${attr("fill", fill ?? "none")}${attr("stroke", stroke)}${stroke ? attr("stroke-width", strokeWidth) : ""}`;
}

function nodeGroupOpen(node: DesignNode, interactive: boolean): string {
  const extra = interactive ? ` data-node-id="${escapeXml(node.id)}"` : "";
  const opacity = node.opacity !== 1 ? attr("opacity", node.opacity) : "";
  const cx = node.width / 2;
  const cy = node.height / 2;
  const rotate = node.rotation ? ` rotate(${node.rotation} ${cx} ${cy})` : "";
  return `<g${extra}${attr("data-name", node.name)}${opacity} transform="translate(${node.x} ${node.y})${rotate}">`;
}

function renderNode(node: DesignNode, interactive: boolean): string {
  if (!node.visible) return "";
  switch (node.type) {
    case "rect":
      return `${nodeGroupOpen(node, interactive)}<rect x="0" y="0" width="${node.width}" height="${node.height}"${attr("rx", node.cornerRadius || null)}${paintAttrs(node)} shape-rendering="crispEdges"/></g>`;
    case "ellipse":
      return `${nodeGroupOpen(node, interactive)}<ellipse cx="${node.width / 2}" cy="${node.height / 2}" rx="${node.width / 2}" ry="${node.height / 2}"${paintAttrs(node)}/></g>`;
    case "line":
      return `${nodeGroupOpen(node, interactive)}<line x1="${node.x1}" y1="${node.y1}" x2="${node.x2}" y2="${node.y2}"${paintAttrs(node)}/></g>`;
    case "path":
      return `${nodeGroupOpen(node, interactive)}<path d="${escapeXml(node.d)}"${paintAttrs(node)}/></g>`;
    case "text":
      return `${nodeGroupOpen(node, interactive)}<text x="0" y="${node.fontSize}" font-family="${escapeXml(node.fontFamily)}" font-size="${node.fontSize}" font-weight="${node.fontWeight}"${attr("fill", node.fill ?? DEFAULTS.textFill)}${node.stroke ? attr("stroke", node.stroke) + attr("stroke-width", node.strokeWidth) : ""}>${escapeXml(node.content)}</text></g>`;
    case "image":
      return `${nodeGroupOpen(node, interactive)}<image href="${escapeXml(node.src)}" x="0" y="0" width="${node.width}" height="${node.height}" preserveAspectRatio="none"${node.stroke ? attr("stroke", node.stroke) + attr("stroke-width", node.strokeWidth) : ""}/></g>`;
    case "group":
      return `${nodeGroupOpen(node, interactive)}${node.children.map((child) => renderNode(child, interactive)).join("")}</g>`;
    default: {
      const exhaustive: never = node;
      throw new Error(`Unsupported node type: ${String(exhaustive)}`);
    }
  }
}

function selectedSubtree(
  frame: Frame,
  nodeIds: string[],
): Array<{ node: DesignNode; ancestors: DesignNode[] }> {
  const idSet = new Set(nodeIds);
  const out: Array<{ node: DesignNode; ancestors: DesignNode[] }> = [];
  const walk = (nodes: DesignNode[], ancestors: DesignNode[]) => {
    for (const node of nodes) {
      if (idSet.has(node.id)) out.push({ node, ancestors });
      else if (node.type === "group") walk(node.children, [...ancestors, node]);
    }
  };
  walk(frame.children, []);
  return out;
}

export function frameInnerSvg(frame: Frame, options: SvgRenderOptions = {}): string {
  const interactive = options.interactive ?? false;
  const background =
    !options.transparent && frame.fill
      ? `<rect data-frame-bg="true" x="0" y="0" width="${frame.width}" height="${frame.height}" fill="${escapeXml(frame.fill)}" shape-rendering="crispEdges"/>`
      : "";
  if (options.selectionOnly?.length) {
    const selected = selectedSubtree(frame, options.selectionOnly);
    const body = selected
      .map(({ node, ancestors }) => {
        const wrap = ancestorTransformAttr(ancestors);
        const inner = renderNode(node, interactive);
        return wrap ? `<g transform="${wrap}">${inner}</g>` : inner;
      })
      .join("");
    return `${background}${body}`;
  }
  return `${background}${frame.children.map((node) => renderNode(node, interactive)).join("")}`;
}

export function frameToSvg(frame: Frame, options: SvgRenderOptions = {}): string {
  const inner = frameInnerSvg(frame, options);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${frame.width}" height="${frame.height}" viewBox="0 0 ${frame.width} ${frame.height}">${inner}</svg>\n`;
}

export function documentFrameToSvg(
  doc: DesignDocument,
  options: SvgRenderOptions & { frameId?: string } = {},
): string {
  const frame = requireFrame(doc, options.frameId);
  return frameToSvg(frame, options);
}

export function svgRootAttributes(frame: Frame): { width: number; height: number; viewBox: string } {
  return {
    width: frame.width,
    height: frame.height,
    viewBox: `0 0 ${frame.width} ${frame.height}`,
  };
}
