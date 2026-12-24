import { DEFAULTS } from "../constants.js";
import { ancestorTransformAttr, nodeTransformAttr, requireFrame } from "./document.js";
import { exportCanvasBox, selectedSubtree } from "./export-bounds.js";
import { effectPad, effectsFilterXml } from "./effects.js";
import { adjustFilterXml, hasAdjust, vignetteXml } from "./adjust.js";
import { firstChildIsMask } from "./group-mask.js";
import { browserImageHref, isFileUrl } from "./image-href.js";
import { clipElementForNode, clipPathShape, pathDBounds } from "./path-shape.js";
import { hasPaint, isGradient, isNoisePaint, isPatternPaint, linearGradientCoords, normalizeStops } from "./paint.js";
import { noiseXml, patternXml } from "./pattern-paint.js";
import { widthProfileOutlines } from "./width-profile.js";
import {
  contributesToSeam,
  exteriorRingPathData,
  filledExteriorPathData,
  unionCoverPathData,
  unionSilhouettePathData,
} from "./boolean.js";
import { localContentBox, nodePivot } from "./transform.js";
import { textBodyXml, textFontAttrs, textMetricsOrEstimate } from "./text-layout.js";
import { floodFromColor } from "./color.js";
import { isExportTransparent } from "./export-flags.js";
import type {
  DesignDocument,
  DesignNode,
  Effect,
  Frame,
  ColorAdjust,
  GroupNode,
  ImageFit,
  ImageNode,
  OuterStrokeEffect,
  Paint,
  StrokeAlign,
  StrokeLineCap,
  StrokeLineJoin,
  TextNode,
} from "./types.js";
import { attr, escapeXml } from "./xml.js";

export interface SvgRenderOptions {
  interactive?: boolean;
  transparent?: boolean;
  selectionOnly?: string[];
  documentPath?: string;
  /** Editor-only URLs for embedded images and approved remote previews. */
  previewHref?: (src: string) => string | undefined;
  /** Rewrite relative image src for the editor (HTTP asset URLs). */
  imageHrefMode?: "embed" | "browser" | "file";
}

class SvgRenderContext {
  defs: string[] = [];
  private seq = 0;
  constructor(readonly options: SvgRenderOptions, private readonly prefix = "") {}

  uid(prefix: string): string {
    this.seq += 1;
    return `${this.prefix}${prefix}_${this.seq}`;
  }

  paintUrl(paint: Paint, kind: string): string | null {
    if (!hasPaint(paint)) return null;
    if (isPatternPaint(paint)) {
      const id = this.uid(`${kind}-pat`);
      this.defs.push(patternXml(id, paint));
      return `url(#${id})`;
    }
    if (isNoisePaint(paint)) {
      const id = this.uid(`${kind}-noise`);
      this.defs.push(noiseXml(id, paint));
      return `url(#${id})`;
    }
    if (!isGradient(paint)) return paint as string;
    const id = this.uid(`${kind}-grad`);
    const stops = emitGradientStops(paint.stops);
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

  wrapAdjust(inner: string, adjust: ColorAdjust | null | undefined, region: null | { x: number; y: number; width: number; height: number }): string {
    if (!hasAdjust(adjust) || !inner) return inner;
    const id = this.uid("adj");
    this.defs.push(adjustFilterXml(id, adjust, region));
    return `<g filter="url(#${id})">${inner}</g>`;
  }

  imageHref(src: string): string {
    if (this.options.imageHrefMode === "browser") {
      const key = src.trim();
      return this.options.previewHref?.(key) ?? browserImageHref(key, this.options.documentPath);
    }
    return isFileUrl(src) ? "" : src;
  }
}

function strokeJoinCap(node: DesignNode): string {
  const join = (node.strokeLineJoin ?? "miter") as StrokeLineJoin;
  const cap = (node.strokeLineCap ?? "butt") as StrokeLineCap;
  return `${attr("stroke-linejoin", join)}${attr("stroke-linecap", cap)}`;
}

function emitGradientStops(stops: Array<{ offset: number; color: string }>): string {
  const normalized = normalizeStops(stops);
  return normalized
    .map((stop, index) => {
      const { color, opacity } = floodFromColor(stop.color);
      let offset = stop.offset;
      const prev = normalized[index - 1];
      if (prev && prev.offset === stop.offset) {
        offset = Math.min(1, stop.offset + 1e-4);
      }
      const opacityAttr = opacity < 1 ? attr("stop-opacity", opacity) : "";
      return `<stop offset="${offset}" stop-color="${escapeXml(color)}"${opacityAttr}/>`;
    })
    .join("");
}

function fillAttr(ctx: SvgRenderContext, paint: Paint): string {
  if (!hasPaint(paint)) return attr("fill", "none");
  if (typeof paint !== "string") return attr("fill", ctx.paintUrl(paint, "fill") ?? "none");
  const { color, opacity } = floodFromColor(paint);
  return attr("fill", color) + (opacity < 1 ? attr("fill-opacity", opacity) : "");
}

function strokePaintAttr(ctx: SvgRenderContext, paint: Paint): string {
  if (!hasPaint(paint)) return "";
  if (typeof paint !== "string") {
    const value = ctx.paintUrl(paint, "stroke");
    return value ? attr("stroke", value) : "";
  }
  const { color, opacity } = floodFromColor(paint);
  return attr("stroke", color) + (opacity < 1 ? attr("stroke-opacity", opacity) : "");
}

function nodeGroupOpen(node: DesignNode, interactive: boolean): string {
  const extra = interactive ? ` data-node-id="${escapeXml(node.id)}"` : "";
  const opacity = node.opacity !== 1 ? attr("opacity", node.opacity) : "";
  const blend =
    node.blendMode && node.blendMode !== "normal" ? attr("style", `mix-blend-mode:${node.blendMode}`) : "";
  return `<g overflow="visible"${extra}${attr("data-name", node.name)}${opacity}${blend} transform="${escapeXml(nodeTransformAttr(node))}">`;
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
  if (hasStroke && node.type === "path" && node.widthProfile && node.widthProfile.length >= 2) {
    const outlines = widthProfileOutlines(node.d, strokeWidth, node.widthProfile, node.strokeLineCap === "round");
    const paint = fillAttr(ctx, stroke);
    const body = hasPaint(fill) ? `<${geom.tag} ${geom.attrs}${fillPart}${attr("stroke", "none")}/>` : "";
    return `${body}${outlines.map((o) => `<path d="${escapeXml(o.d)}" fill-rule="${o.rule}"${paint}/>`).join("")}`;
  }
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
  const rings = exteriorRingPathData(node.children, node.outline.strokeWidth, join, "round", firstChildIsMask(node));
  if (rings.length === 0) return "";
  const fill = fillAttr(ctx, node.outline.stroke);
  return rings
    .map(
      (ring) =>
        `<path transform="translate(${ring.x} ${ring.y})" d="${escapeXml(ring.d)}" fill-rule="evenodd"${fill}${attr("stroke", "none")}/>`,
    )
    .join("");
}

function seamWidth(outline: NonNullable<GroupNode["outline"]>): number {
  if (outline.detailWidth !== undefined) return outline.detailWidth;
  return Math.max(1.5, outline.strokeWidth / 3);
}

function maskSeamByAbove(ctx: SvgRenderContext, xml: string, above: DesignNode[]): string {
  if (!xml) return "";
  const cover = unionCoverPathData(above);
  if (!cover) return xml;
  const maskId = ctx.uid("seam");
  ctx.defs.push(
    `<mask id="${maskId}" maskUnits="userSpaceOnUse" x="-8000" y="-8000" width="16000" height="16000"><rect x="-8000" y="-8000" width="16000" height="16000" fill="#ffffff"/><path transform="translate(${cover.x} ${cover.y})" d="${escapeXml(cover.d)}" fill="#000000" fill-rule="evenodd"/></mask>`,
  );
  return `<g mask="url(#${maskId})">${xml}</g>`;
}

function renderSeamStroke(
  ctx: SvgRenderContext,
  outline: NonNullable<GroupNode["outline"]>,
  child: DesignNode,
  above: DesignNode[],
): string {
  if (!contributesToSeam(child)) return "";
  const join = outline.strokeLineJoin ?? "round";
  const width = seamWidth(outline);
  const stroke = strokePaintAttr(ctx, outline.stroke);
  let xml = "";
  if (child.type === "group") {
    let own = "";
    if (firstChildIsMask(child)) {
      const mask = child.children[0];
      const fills = child.children.slice(1).filter(contributesToSeam);
      const sil = mask && fills.length > 0 ? unionSilhouettePathData([mask, ...fills], true) : null;
      own = sil
        ? `<path transform="translate(${sil.x} ${sil.y})" d="${escapeXml(sil.d)}" fill="none" fill-rule="evenodd"${stroke}${attr("stroke-width", width)}${attr("stroke-linejoin", join)}${attr("stroke-linecap", "round")}/>`
        : "";
    }
    const nested = firstChildIsMask(child)
      ? ""
      : child.children
          .map((nestedChild, index) => renderSeamStroke(ctx, outline, nestedChild, child.children.slice(index + 1)))
          .join("");
    xml = `<g transform="${nodeTransformAttr(child)}">${own}${nested}</g>`;
  } else {
    const geom = shapeGeometry(child);
    if (!geom) return "";
    xml = `<g transform="${nodeTransformAttr(child)}"><${geom.tag} ${geom.attrs}${attr("fill", "none")}${stroke}${attr("stroke-width", width)}${attr("stroke-linejoin", join)}${attr("stroke-linecap", "round")}/></g>`;
  }
  return maskSeamByAbove(ctx, xml, above);
}

function renderGroupOutlineDetail(ctx: SvgRenderContext, node: GroupNode): string {
  if (!node.outline?.detail || !hasPaint(node.outline.stroke) || node.outline.strokeWidth <= 0) return "";
  const skipMask = firstChildIsMask(node);
  const kids = node.children.filter((child, index) => !(skipMask && index === 0));
  return kids.map((child, index) => renderSeamStroke(ctx, node.outline!, child, kids.slice(index + 1))).join("");
}

function clipPathXml(maskNode: DesignNode): string {
  return clipPathShape(maskNode, nodeTransformAttr(maskNode));
}

function outlinePad(node: DesignNode): number {
  if (node.type !== "group" || !node.outline || !hasPaint(node.outline.stroke) || node.outline.strokeWidth <= 0) {
    return 0;
  }
  return node.outline.strokeWidth;
}

function renderOuterEffectLayers(
  ctx: SvgRenderContext,
  node: DesignNode,
  effects: Effect[],
  silhouettePad: number,
): string {
  const outers = effects.filter(
    (effect): effect is Extract<Effect, { type: "outerGlow" | "dropShadow" }> =>
      effect.type === "outerGlow" || effect.type === "dropShadow",
  );
  if (outers.length === 0) return "";
  return outers
    .map((effect) => {
      const geom = filledExteriorPathData(node, silhouettePad, effect.type === "dropShadow");
      if (!geom) return "";
      const id = ctx.uid(effect.type === "dropShadow" ? "sh" : "glow");
      const box = localContentBox(node);
      const xml = effectsFilterXml(
        id,
        [effect],
        Math.max(geom.width, geom.x + geom.width, box.maxX, node.width),
        Math.max(geom.height, geom.y + geom.height, box.maxY, node.height),
        false,
      );
      if (!xml) return "";
      ctx.defs.push(xml);
      const rule = effect.type === "dropShadow" ? "evenodd" : "nonzero";
      return `<g filter="url(#${id})"><path transform="translate(${geom.x} ${geom.y})" d="${escapeXml(geom.d)}" fill="#ffffff" fill-rule="${rule}"/></g>`;
    })
    .join("");
}

const IMAGE_ASPECT: Record<ImageFit, string> = {
  fill: "none",
  cover: "xMidYMid slice",
  contain: "xMidYMid meet",
};

function renderImage(ctx: SvgRenderContext, node: ImageNode): string {
  const href = ctx.imageHref(node.src);
  const aspect = IMAGE_ASPECT[node.fit ?? "fill"];
  const radius = Math.min(node.cornerRadius ?? 0, node.width / 2, node.height / 2);
  const box = `x="0" y="0" width="${node.width}" height="${node.height}"`;
  let image = href
    ? `<image href="${escapeXml(href)}" ${box} preserveAspectRatio="${aspect}"/>`
    : `<rect ${box} fill="#88888822" stroke="#888888" stroke-dasharray="4 4"/>`;
  if (ctx.options.interactive || radius > 0 || node.fit === "cover") {
    // cover overflows the box before clipping; the clip also rounds the corners.
    const clipId = ctx.uid("imgclip");
    const clip = `<clipPath id="${clipId}" clipPathUnits="userSpaceOnUse"><rect ${box}${radius > 0 ? attr("rx", radius) : ""}/></clipPath>`;
    // In the editor the clip and border resize in place alongside the same image.
    if (!ctx.options.interactive) ctx.defs.push(clip);
    image = `${ctx.options.interactive ? clip : ""}<g clip-path="url(#${clipId})">${image}</g>`;
  }
  if (!hasPaint(node.stroke) || !(node.strokeWidth > 0)) return image;
  const stroke = `${strokePaintAttr(ctx, node.stroke)}${attr("stroke-width", node.strokeWidth)}`;
  return `${image}<rect ${box}${radius > 0 ? attr("rx", radius) : ""} fill="none"${stroke}/>`;
}

function renderText(ctx: SvgRenderContext, node: TextNode): string {
  const metrics = textMetricsOrEstimate(node);
  let pathId: string | undefined;
  if (node.textPath) {
    pathId = ctx.uid("tpath");
    ctx.defs.push(`<path id="${pathId}" d="${escapeXml(node.textPath.d)}"/>`);
  }
  const font = textFontAttrs(node);
  const inner = textBodyXml(node, metrics, pathId);
  const fill = fillAttr(ctx, node.fill ?? DEFAULTS.textFill);
  const width = node.strokeWidth;
  if (!hasPaint(node.stroke) || !(width > 0)) {
    return `<text${font}${fill}>${inner}</text>`;
  }
  const stroke = strokePaintAttr(ctx, node.stroke);
  const joinCap = strokeJoinCap(node);
  const align: StrokeAlign = node.strokeAlign ?? "center";
  if (align === "inside") {
    // Stroke on top of the fill, clipped to the glyphs: only the inner half shows.
    const clipId = ctx.uid("tclip");
    ctx.defs.push(`<clipPath id="${clipId}" clipPathUnits="userSpaceOnUse"><text${font}>${inner}</text></clipPath>`);
    return `<text${font}${fill}>${inner}</text><g clip-path="url(#${clipId})"><text${font}${attr("fill", "none")}${stroke}${attr("stroke-width", width * 2)}${joinCap}>${inner}</text></g>`;
  }
  // Stroke behind the fill so letters keep their full weight. center shows width/2 outside,
  // outside shows the full width outside (same visible ring as shapes with strokeAlign outside).
  const drawn = align === "outside" ? width * 2 : width;
  return `<text${font}${fill}${stroke}${attr("stroke-width", drawn)}${joinCap} paint-order="stroke">${inner}</text>`;
}

/** outerStroke rings, widest first so narrower rings sit on top. Drawn behind the node body. */
function renderOuterStrokes(ctx: SvgRenderContext, node: DesignNode, silhouettePad: number): string {
  const rings = (node.effects ?? [])
    .filter((effect): effect is OuterStrokeEffect => effect.type === "outerStroke" && effect.width > 0)
    .sort((a, b) => b.width - a.width);
  if (rings.length === 0) return "";
  return rings
    .map((ring) => {
      const { color, opacity } = floodFromColor(ring.color, ring.opacity ?? 1);
      const paint = `${attr("fill", color)}${attr("stroke", color)}${attr("stroke-width", ring.width * 2)}${attr("stroke-linejoin", ring.join ?? "round")} stroke-linecap="round"${opacity < 1 ? attr("opacity", opacity) : ""}`;
      if (node.type === "text") {
        let pathId: string | undefined;
        if (node.textPath) {
          pathId = ctx.uid("tpath");
          ctx.defs.push(`<path id="${pathId}" d="${escapeXml(node.textPath.d)}"/>`);
        }
        const metrics = textMetricsOrEstimate(node);
        const inner = textBodyXml(node, metrics, pathId);
        return `<text${textFontAttrs(node)}${paint}>${inner}</text>`;
      }
      const geom = filledExteriorPathData(node, silhouettePad, false);
      if (!geom) return "";
      return `<path transform="translate(${geom.x} ${geom.y})" d="${escapeXml(geom.d)}"${paint}/>`;
    })
    .join("");
}

function renderNode(ctx: SvgRenderContext, node: DesignNode, interactive: boolean): string {
  if (!node.visible) return "";
  return `${nodeGroupOpen(node, interactive)}${renderNodeBody(ctx, node, interactive)}</g>`;
}

function renderNodeBody(ctx: SvgRenderContext, node: DesignNode, interactive: boolean): string {
  const ownOutlinePad = outlinePad(node);
  let body = "";
  switch (node.type) {
    case "rect":
    case "ellipse":
    case "path":
    case "line":
      body = paintShape(ctx, node, node.fill, node.stroke, node.strokeWidth);
      break;
    case "text":
      body = renderText(ctx, node);
      break;
    case "image":
      body = renderImage(ctx, node);
      break;
    case "group": {
      const ring = renderGroupOutline(ctx, node);
      const detail = renderGroupOutlineDetail(ctx, node);
      if (node.mask && node.children.length > 0) {
        const maskNode = node.children[0];
        const maskId = ctx.uid("smask");
        const source = renderNode(ctx, { ...maskNode, visible: true } as DesignNode, false);
        // alpha: force the mask content white so only its alpha counts.
        let content = source;
        if (node.mask === "alpha") {
          const whiteId = ctx.uid("white");
          ctx.defs.push(
            `<filter id="${whiteId}" x="-8000" y="-8000" width="16000" height="16000" filterUnits="userSpaceOnUse" color-interpolation-filters="sRGB"><feColorMatrix type="matrix" values="0 0 0 0 1 0 0 0 0 1 0 0 0 0 1 0 0 0 1 0"/></filter>`,
          );
          content = `<g filter="url(#${whiteId})">${source}</g>`;
        }
        ctx.defs.push(
          `<mask id="${maskId}" maskUnits="userSpaceOnUse" x="-8000" y="-8000" width="16000" height="16000">${content}</mask>`,
        );
        const masked = node.children.slice(1).map((child) => renderNode(ctx, child, interactive)).join("");
        body = `${ring}<g mask="url(#${maskId})">${masked}${detail}</g>`;
      } else if (node.clip && node.children.length > 0) {
        const maskNode = node.children[0];
        const rest = node.children.slice(1);
        const clipId = ctx.uid("mask");
        ctx.defs.push(
          `<clipPath id="${clipId}" clipPathUnits="userSpaceOnUse">${clipPathXml(maskNode)}</clipPath>`,
        );
        const clipped = rest.map((child) => renderNode(ctx, child, interactive)).join("");
        // Outer ring stays behind children so covered sibling rings cannot show through.
        // Clip the painted children (and inner seams) to the clip shape so nothing spills.
        body = `${ring}<g clip-path="url(#${clipId})">${clipped}${detail}</g>`;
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
  const effects = node.effects ?? [];
  // Dilate only this node's own outline so a parent ring cannot turn a child's
  // offset dropShadow into an all-around halo.
  const outerXml = renderOuterEffectLayers(ctx, node, effects, ownOutlinePad);
  const restEffects = outerXml
    ? effects.filter((effect) => effect.type !== "outerGlow" && effect.type !== "dropShadow")
    : effects;
  const rings = renderOuterStrokes(ctx, node, ownOutlinePad);
  const filtered = ctx.wrapFilters(`${rings}${body}`, restEffects, extent.width, extent.height);
  return ctx.wrapAdjust(`${outerXml}${filtered}`, node.adjust, adjustRegion(node, extent));
}

function adjustRegion(node: DesignNode, extent: { width: number; height: number }) {
  const pad = effectPad(node.effects ?? []) + outlinePad(node) + 8;
  const box = localContentBox(node);
  const minX = Math.min(0, box.minX) - pad;
  const minY = Math.min(0, box.minY) - pad;
  return {
    x: minX,
    y: minY,
    width: Math.max(extent.width, box.maxX) + pad - minX,
    height: Math.max(extent.height, box.maxY) + pad - minY,
  };
}

function filterExtent(node: DesignNode): { width: number; height: number } {
  let width = Math.max(1, node.width);
  let height = Math.max(1, node.height);
  if (node.type === "text") {
    const box = localContentBox(node);
    width = Math.max(width, box.maxX + node.strokeWidth);
    height = Math.max(height, box.maxY + node.strokeWidth);
  }
  if (node.type === "path") {
    const bounds = pathDBounds(node.d);
    if (bounds) {
      width = Math.max(width, bounds.x + bounds.width);
      height = Math.max(height, bounds.y + bounds.height);
    }
  }
  if (node.type === "group") {
    for (const child of node.children) {
      const childExtent = filterExtent(child);
      width = Math.max(width, child.x + childExtent.width);
      height = Math.max(height, child.y + childExtent.height);
    }
    const extra = node.outline?.strokeWidth ?? 0;
    width += extra * 2;
    height += extra * 2;
  }
  if (node.rotation) {
    const pivot = nodePivot(node);
    const dx = Math.max(pivot.x, width - pivot.x);
    const dy = Math.max(pivot.y, height - pivot.y);
    const rad = Math.hypot(dx, dy);
    width = Math.max(width, pivot.x + rad);
    height = Math.max(height, pivot.y + rad);
  }
  return { width, height };
}

/** Local defs keep a draft isolated from the committed frame and other selected nodes. */
export function nodePreviewSvg(node: DesignNode, index: number, options: SvgRenderOptions): string {
  const ctx = new SvgRenderContext(options, `draft${index}_`);
  const body = renderNodeBody(ctx, node, true);
  return ctx.defs.length ? `<defs>${ctx.defs.join("")}</defs>${body}` : body;
}

export function frameInnerSvg(frame: Frame, options: SvgRenderOptions = {}): string {
  const ctx = new SvgRenderContext(options);
  const interactive = options.interactive ?? false;
  const selection = Boolean(options.selectionOnly?.length);
  const transparent = selection || isExportTransparent(frame, options.transparent);
  const background =
    !selection && !transparent && frame.fill
      ? `<rect data-frame-bg="true" x="0" y="0" width="${frame.width}" height="${frame.height}" fill="${escapeXml(frame.fill)}" shape-rendering="crispEdges"/>`
      : "";
  let vignette = "";
  if (!selection && frame.vignette && frame.vignette.amount > 0) {
    const v = vignetteXml(ctx.uid("vignette"), frame.vignette, frame.width, frame.height);
    ctx.defs.push(v.defs);
    vignette = v.body;
  }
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
  // Frame grading covers the background too; the vignette sits on top, ungraded.
  const graded = selection
    ? body
    : ctx.wrapAdjust(`${background}${body}`, frame.adjust, interactive ? null : { x: -8, y: -8, width: frame.width + 16, height: frame.height + 16 });
  const defs = ctx.defs.length ? `<defs>${ctx.defs.join("")}</defs>` : "";
  return selection || !hasAdjust(frame.adjust) ? `${defs}${background}${body}${vignette}` : `${defs}${graded}${vignette}`;
}

export function frameToSvg(frame: Frame, options: SvgRenderOptions = {}): string {
  const inner = frameInnerSvg(frame, options);
  const box = exportCanvasBox(frame, options.selectionOnly);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" overflow="hidden" width="${box.width}" height="${box.height}" viewBox="${box.minX} ${box.minY} ${box.width} ${box.height}">${inner}</svg>\n`;
}

export function documentFrameToSvg(
  doc: DesignDocument,
  options: SvgRenderOptions & { frameId?: string } = {},
): string {
  const frame = requireFrame(doc, options.frameId);
  return frameToSvg(frame, options);
}
