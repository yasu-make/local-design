import { DEFAULTS } from "../constants.js";
import { ancestorTransformAttr, nodeTransformAttr, requireFrame } from "./document.js";
import { effectsFilterXml } from "./effects.js";
import { browserImageHref, isDataUrl, isRemoteUrl } from "./image-href.js";
import { clipElementForNode, clipPathShape } from "./path-shape.js";
import { hasPaint, isGradient, linearGradientCoords, normalizeStops } from "./paint.js";
import { exteriorRingPathData } from "./boolean.js";
import { floodFromColor } from "./color.js";
import { isExportTransparent } from "./export-flags.js";
import type {
  DesignDocument,
  DesignNode,
  Effect,
  Frame,
  GroupNode,
  Paint,
  StrokeAlign,
  StrokeLineCap,
  StrokeLineJoin,
} from "./types.js";

export interface SvgRenderOptions {
  interactive?: boolean;
  transparent?: boolean;
  selectionOnly?: string[];
  documentPath?: string;
  /** Rewrite relative image src for the editor (HTTP asset URLs). */
  imageHrefMode?: "embed" | "browser" | "file";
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

class SvgRenderContext {
  defs: string[] = [];
  private seq = 0;
  constructor(readonly options: SvgRenderOptions) {}

  uid(prefix: string): string {
    this.seq += 1;
    return `${prefix}_${this.seq}`;
  }

  paintUrl(paint: Paint, kind: string): string | null {
    if (!hasPaint(paint)) return null;
    if (!isGradient(paint)) return paint as string;
    const id = this.uid(`${kind}-grad`);
    const stops = normalizeStops(paint.stops)
      .map((stop) => {
        const { color, opacity } = floodFromColor(stop.color);
        const opacityAttr = opacity < 1 ? attr("stop-opacity", opacity) : "";
        return `<stop offset="${stop.offset}" stop-color="${escapeXml(color)}"${opacityAttr}/>`;
      })
      .join("");
    if (paint.type === "linear") {
      const c = linearGradientCoords(paint);
      this.defs.push(
        `<linearGradient id="${id}" gradientUnits="objectBoundingBox"${attr("x1", c.x1)}${attr("y1", c.y1)}${attr("x2", c.x2)}${attr("y2", c.y2)}>${stops}</linearGradient>`,
      );
    } else {
      const cx = paint.cx ?? 0.5;
      const cy = paint.cy ?? 0.5;
      const r = paint.r ?? 0.5;
      const fx = paint.fx ?? cx;
      const fy = paint.fy ?? cy;
      this.defs.push(
        `<radialGradient id="${id}" gradientUnits="objectBoundingBox"${attr("cx", cx)}${attr("cy", cy)}${attr("r", r)}${attr("fx", fx)}${attr("fy", fy)}>${stops}</radialGradient>`,
      );
    }
    return `url(#${id})`;
  }

  wrapFilters(inner: string, effects: Effect[], width: number, height: number): string {
    if (!effects.length) return inner;
    const id = this.uid("fx");
    const w = Math.max(1, width);
    const h = Math.max(1, height);
    const xml = effectsFilterXml(id, effects, w, h);
    if (!xml) return inner;
    this.defs.push(xml);
    return `<g filter="url(#${id})">${inner}</g>`;
  }

  imageHref(src: string): string {
    if (isDataUrl(src) || isRemoteUrl(src)) return src;
    if (this.options.imageHrefMode === "browser") {
      return browserImageHref(src, this.options.documentPath);
    }
    return src;
  }
}

function strokeJoinCap(node: DesignNode): string {
  const join = (node.strokeLineJoin ?? "miter") as StrokeLineJoin;
  const cap = (node.strokeLineCap ?? "butt") as StrokeLineCap;
  return `${attr("stroke-linejoin", join)}${attr("stroke-linecap", cap)}`;
}

function fillAttr(ctx: SvgRenderContext, paint: Paint): string {
  const value = ctx.paintUrl(paint, "fill");
  return attr("fill", value ?? "none");
}

function strokePaintAttr(ctx: SvgRenderContext, paint: Paint): string {
  const value = ctx.paintUrl(paint, "stroke");
  return value ? attr("stroke", value) : "";
}

function nodeGroupOpen(node: DesignNode, interactive: boolean): string {
  const extra = interactive ? ` data-node-id="${escapeXml(node.id)}"` : "";
  const opacity = node.opacity !== 1 ? attr("opacity", node.opacity) : "";
  return `<g overflow="visible"${extra}${attr("data-name", node.name)}${opacity} transform="${nodeTransformAttr(node)}">`;
}

function shapeGeometry(node: DesignNode): { tag: string; attrs: string; clip: string } | null {
  switch (node.type) {
    case "rect":
      return {
        tag: "rect",
        attrs: `x="0" y="0" width="${node.width}" height="${node.height}"${attr("rx", node.cornerRadius || null)} shape-rendering="crispEdges"`,
        clip: clipElementForNode(node),
      };
    case "ellipse":
      return {
        tag: "ellipse",
        attrs: `cx="${node.width / 2}" cy="${node.height / 2}" rx="${node.width / 2}" ry="${node.height / 2}"`,
        clip: clipElementForNode(node),
      };
    case "path":
      return {
        tag: "path",
        attrs: `d="${escapeXml(node.d)}" fill-rule="evenodd"`,
        clip: clipElementForNode(node),
      };
    case "line":
      return {
        tag: "line",
        attrs: `x1="${node.x1}" y1="${node.y1}" x2="${node.x2}" y2="${node.y2}"`,
        clip: "",
      };
    default:
      return null;
  }
}

function paintShape(
  ctx: SvgRenderContext,
  node: DesignNode,
  fill: Paint,
  stroke: Paint,
  strokeWidth: number,
): string {
  const geom = shapeGeometry(node);
  if (!geom) return "";
  const joinCap = strokeJoinCap(node);
  const align: StrokeAlign = node.strokeAlign ?? "center";
  const hasStroke = hasPaint(stroke) && strokeWidth > 0;
  const fillPart = fillAttr(ctx, fill);
  const strokePart = hasStroke ? strokePaintAttr(ctx, stroke) : "";

  if (!hasStroke || align === "center" || node.type === "line") {
    return `<${geom.tag} ${geom.attrs}${fillPart}${strokePart}${hasStroke ? attr("stroke-width", strokeWidth) : ""}${joinCap}/>`;
  }

  if (align === "inside" && geom.clip) {
    const clipId = ctx.uid("clip");
    ctx.defs.push(`<clipPath id="${clipId}" clipPathUnits="userSpaceOnUse">${geom.clip}</clipPath>`);
    return `<g clip-path="url(#${clipId})"><${geom.tag} ${geom.attrs}${fillPart}${strokePart}${attr("stroke-width", strokeWidth * 2)}${joinCap}/></g>`;
  }

  if (align === "outside") {
    const pad = Math.max(strokeWidth * 2, 1);
    const maskId = ctx.uid("out");
    const hole = geom.clip.replace("/>", ` fill="#000000" fill-rule="evenodd"/>`);
    ctx.defs.push(
      `<mask id="${maskId}" maskUnits="userSpaceOnUse" x="${-pad}" y="${-pad}" width="${node.width + pad * 2}" height="${node.height + pad * 2}"><rect x="${-pad}" y="${-pad}" width="${node.width + pad * 2}" height="${node.height + pad * 2}" fill="#ffffff"/>${hole}</mask>`,
    );
    const strokeEl = `<g mask="url(#${maskId})"><${geom.tag} ${geom.attrs}${attr("fill", "none")}${strokePart}${attr("stroke-width", strokeWidth * 2)}${joinCap}/></g>`;
    const fillEl = hasPaint(fill) ? `<${geom.tag} ${geom.attrs}${fillPart}${attr("stroke", "none")}/>` : "";
    return `${strokeEl}${fillEl}`;
  }

  return `<${geom.tag} ${geom.attrs}${fillPart}${strokePart}${attr("stroke-width", strokeWidth)}${joinCap}/>`;
}

function renderGroupOutline(ctx: SvgRenderContext, node: GroupNode): string {
  if (!node.outline || !hasPaint(node.outline.stroke) || node.outline.strokeWidth <= 0) return "";
  const join = node.outline.strokeLineJoin ?? "round";
  const ring = exteriorRingPathData(node.children, node.outline.strokeWidth, join, "round", node.clip);
  if (!ring) return "";
  const fill = fillAttr(ctx, node.outline.stroke);
  return `<path transform="translate(${ring.x} ${ring.y})" d="${escapeXml(ring.d)}" fill-rule="evenodd"${fill}${attr("stroke", "none")}/>`;
}

function renderGroupOutlineDetail(ctx: SvgRenderContext, node: GroupNode): string {
  if (!node.outline?.detail || !hasPaint(node.outline.stroke) || node.outline.strokeWidth <= 0) return "";
  const join = node.outline.strokeLineJoin ?? "round";
  const innerW = Math.max(1.5, node.outline.strokeWidth / 3);
  const stroke = strokePaintAttr(ctx, node.outline.stroke);
  const skipMask = Boolean(node.clip);
  return node.children
    .filter((child, index) => child.visible && !(skipMask && index === 0))
    .map((child) => {
      const geom = shapeGeometry(child);
      if (!geom) {
        if (child.type !== "group") return "";
        return `<g transform="${nodeTransformAttr(child)}">${renderGroupOutlineDetail(ctx, child)}</g>`;
      }
      return `<g transform="${nodeTransformAttr(child)}"><${geom.tag} ${geom.attrs}${attr("fill", "none")}${stroke}${attr("stroke-width", innerW)}${attr("stroke-linejoin", join)}${attr("stroke-linecap", "round")}/></g>`;
    })
    .join("");
}

function renderNode(ctx: SvgRenderContext, node: DesignNode, interactive: boolean): string {
  if (!node.visible) return "";
  const open = nodeGroupOpen(node, interactive);
  let body = "";
  switch (node.type) {
    case "rect":
    case "ellipse":
    case "path":
    case "line":
      body = paintShape(ctx, node, node.fill, node.stroke, node.strokeWidth);
      break;
    case "text": {
      const fill = fillAttr(ctx, node.fill ?? DEFAULTS.textFill);
      const stroke = hasPaint(node.stroke)
        ? `${strokePaintAttr(ctx, node.stroke)}${attr("stroke-width", node.strokeWidth)}${strokeJoinCap(node)}`
        : "";
      body = `<text x="0" y="${node.fontSize}" font-family="${escapeXml(node.fontFamily)}" font-size="${node.fontSize}" font-weight="${node.fontWeight}"${fill}${stroke}>${escapeXml(node.content)}</text>`;
      break;
    }
    case "image": {
      const href = ctx.imageHref(node.src);
      const stroke = hasPaint(node.stroke)
        ? `${strokePaintAttr(ctx, node.stroke)}${attr("stroke-width", node.strokeWidth)}`
        : "";
      body = `<image href="${escapeXml(href)}" x="0" y="0" width="${node.width}" height="${node.height}" preserveAspectRatio="none"${stroke}/>`;
      break;
    }
    case "group": {
      const ring = renderGroupOutline(ctx, node);
      const detail = renderGroupOutlineDetail(ctx, node);
      if (node.clip && node.children.length > 0) {
        const maskNode = node.children[0];
        const rest = node.children.slice(1);
        const clipId = ctx.uid("mask");
        ctx.defs.push(
          `<clipPath id="${clipId}" clipPathUnits="userSpaceOnUse">${clipPathShape(maskNode, nodeTransformAttr(maskNode))}</clipPath>`,
        );
        body = `${ring}<g clip-path="url(#${clipId})">${rest.map((child) => renderNode(ctx, child, interactive)).join("")}${detail}</g>`;
      } else {
        body = `${ring}${node.children.map((child) => renderNode(ctx, child, interactive)).join("")}${detail}`;
      }
      break;
    }
    default: {
      const exhaustive: never = node;
      throw new Error(`Unsupported node type: ${String(exhaustive)}`);
    }
  }
  const extent = filterExtent(node);
  const filtered = ctx.wrapFilters(body, node.effects ?? [], extent.width, extent.height);
  return `${open}${filtered}</g>`;
}

function filterExtent(node: DesignNode): { width: number; height: number } {
  let width = Math.max(1, node.width);
  let height = Math.max(1, node.height);
  if (node.type === "group") {
    for (const child of node.children) {
      width = Math.max(width, child.x + child.width);
      height = Math.max(height, child.y + child.height);
    }
    const extra = node.outline?.strokeWidth ?? 0;
    width += extra * 2;
    height += extra * 2;
  }
  return { width, height };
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
  const ctx = new SvgRenderContext(options);
  const interactive = options.interactive ?? false;
  const transparent = isExportTransparent(frame, options.transparent);
  const background =
    !transparent && frame.fill
      ? `<rect data-frame-bg="true" x="0" y="0" width="${frame.width}" height="${frame.height}" fill="${escapeXml(frame.fill)}" shape-rendering="crispEdges"/>`
      : "";
  let body = "";
  if (options.selectionOnly?.length) {
    const selected = selectedSubtree(frame, options.selectionOnly);
    body = selected
      .map(({ node, ancestors }) => {
        const wrap = ancestorTransformAttr(ancestors);
        const inner = renderNode(ctx, node, interactive);
        return wrap ? `<g transform="${wrap}">${inner}</g>` : inner;
      })
      .join("");
  } else {
    body = frame.children.map((node) => renderNode(ctx, node, interactive)).join("");
  }
  const defs = ctx.defs.length ? `<defs>${ctx.defs.join("")}</defs>` : "";
  return `${defs}${background}${body}`;
}

export function frameToSvg(frame: Frame, options: SvgRenderOptions = {}): string {
  const inner = frameInnerSvg(frame, options);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" overflow="visible" width="${frame.width}" height="${frame.height}" viewBox="0 0 ${frame.width} ${frame.height}">${inner}</svg>\n`;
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
