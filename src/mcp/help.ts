import { COORDINATE_SYSTEM, STROKE_DEFAULT_HELP } from "../constants.js";

export const HELP_TOPICS = [
  "coordinates",
  "gradients",
  "effects",
  "shine",
  "clip",
  "outline",
  "responses",
  "export",
  "text",
  "compositing",
  "layout",
] as const;

export type HelpTopic = (typeof HELP_TOPICS)[number];

const TOPICS: Record<HelpTopic, string> = {
  layout: `align_nodes {ids, align: left|center|right|top|middle|bottom, relativeTo: auto|parent|selection} moves siblings by their drawn box (text = glyph ink after rotation/scale; stroke and effects ignored). auto aligns one node to its parent (frame or group box) and several to their union. distribute_nodes {ids, axis: horizontal|vertical, gap?} evens the gaps (outer two stay; 3+ nodes) or packs with a fixed gap. export_review {frameId, sizes (default 640w,320w,160w), grayscale (default true)} returns one image with the frame at those sizes plus a grayscale copy, and the export warnings: check titles still read at 160w and the gray copy still separates subject from background. Export warnings: near_edge/off_center (layout), text_overflow {id, box, overflow:{left,top,right,bottom}} when text (with stroke/outerStroke) crosses the frame edge, low_contrast {id, ratio, text, background, box} when no boundary from fill to stroke to rings to what is painted behind the text reaches WCAG 3:1.`,
  compositing: `Soft mask: a group with mask:"alpha" (or "luminance") uses its first child as the mask and does not paint it. Give that child a gradient fill such as {type:"linear",angle:90,stops:[{offset:0.5,color:"#ffffffff"},{offset:1,color:"#ffffff00"}]} to fade the rest out; luminance uses brightness (black hides). mask wins over clip; bounds follow the mask child like clip. Color grading: adjust {brightness -1..1, contrast -1..1, saturation -1..1 (-1 = gray), hue degrees, tint {color, amount 0..1}} on any node or group (applied after its effects) or on a frame via add_frame/update_frame (grades the background too). Frame vignette {amount 0..1, size 0..1 where darkening starts (default 0.5), color (default black)} darkens the corners on top of everything. Images: fit "fill" (stretch, default) | "cover" (fill the box, crop) | "contain" (letterbox), cornerRadius rounds the corners.`,
  text: `Text nodes: content (\\n = new line), fontFamily, fontSize, fontWeight, textAlign left|center|right (aligns lines to each other), letterSpacing (px), lineHeight (multiple of fontSize, default 1.2), textPath {d, startOffset 0–1} puts glyphs on a local path (textAlign picks the anchor). width/height are measured by resvg on save and export (glyph ink box, no stroke) and drive selection, rotation pivot, effects, ids export, and layout warnings; you cannot set them. Stroke is drawn behind the fill: strokeAlign center shows strokeWidth/2 outside the glyph, outside shows the full strokeWidth, inside keeps it within the glyph. Extra rings: effects [{type:"outerStroke", width, color}] (width from the glyph edge; stack several for double outlines). Fonts: system fonts plus .ttf/.otf/.ttc in the document folder, its fonts/ folder, and assetRoots (use the font's family name in fontFamily).`,
  coordinates: `${COORDINATE_SYSTEM} ${STROKE_DEFAULT_HELP} Path d with x=116..396 reports width 280. Line endpoints set the box from the segment, not from the origin. Clip groups report the clipped mask box.`,
  gradients: `fill/stroke: hex (#RRGGBBAA is translucent), null, or a gradient. Linear: {type:"linear", angle, stops} (0=left→right, 90=top→bottom) or x1,y1,x2,y2 in 0–1. Radial: {type:"radial", cx, cy, r, stops}. Hard edge: two stops at the same offset, e.g. {offset:0.4,color:"#ffffff"} then {offset:0.4,color:"#ffffff00"}.`,
  effects: `effects: dropShadow {x,y,blur,spread?,color,opacity?}, outerGlow {blur,spread?,color,opacity?}, innerShadow, innerGlow, layerBlur {blur}, outerStroke {width,color,opacity?,join?} (solid ring behind text/shapes, width from the edge). dropShadow/outerGlow work on clip groups, including inside an outlined parent. blendMode: multiply|screen|overlay|...`,
  shine: `Clipped highlight: add a clip group (first child = mask) with a linear/radial fill. Hard shine uses duplicate stop offsets. Put highlights on role:"decor" so they skip outline and seams. Do not mark the body decor.`,
  clip: `clip:true on a group: first child is the clip path and is not painted. Nothing draws outside it. Outer outline of a parent is the union silhouette, painted behind children.`,
  outline: `Group outline is a filled ring outside each visible part (same holes as before: boolean-subtract interiors stay seam-only; open shackle/handle bays keep a thick ring). Overlapping sibling interiors are subtracted so a ring cannot show through translucent glass. outline.detail draws seams on inner part edges; outline.detailWidth is seam width. seam:false skips that part's seams only (outer ring stays). role:"decor" skips outline, seams, and the union. If outline.detail is off, a seam patch has no visual effect and update_nodes warns.`,
  responses: `Editing tools return {ids:[{id,parent}], warnings} by default. add/group/duplicate/delete include nested child ids. update_nodes returns only the patched ids. Pass return:"full" for compact nodes (no childIds+children together). JSON is compact: no indent, defaults omitted, floats to 2 decimals. Unknown keys error with a suggestion (fil→fill, colour→color). get_node uses id; ungroup_node uses id; export selection uses ids.`,
  export: `export_png size and export_all sizes use Figma-style specs: 2x, 0.5x, 64w, 128h (default 1x / 1x,2x). One uniform scale; SVG ignores size. ids/nodeIds crop PNG and SVG to the selection visual bounds (union in frame space, including group transforms, rotation, stroke, effects, outline), not the frame; frame fill is omitted. Pattern {name}@{size}.{ext} ({scale} is the numeric scale). Duplicate output names error. Layout warnings {code:"near_edge"|"off_center", contentBounds:[x0,y0,x1,y1], dx, dy, suggest} plus text_overflow and low_contrast (help topic layout) and unchangedSincePrevious when the output hash matches. Image src: data URL or a path in the document folder; export also allows assetRoots and LOCAL_DESIGN_ASSET_ROOTS. file: and remote http(s) images are rejected on export.`,
};

export function helpIndex(): string {
  return `Topics: ${HELP_TOPICS.join(", ")}. Call help with {topic} for one of them.`;
}

export function helpTopic(topic?: string): { topic: string; text: string } {
  if (!topic) return { topic: "index", text: helpIndex() };
  if ((HELP_TOPICS as readonly string[]).includes(topic)) {
    return { topic, text: TOPICS[topic as HelpTopic] };
  }
  return { topic: "index", text: `Unknown topic "${topic}". ${helpIndex()}` };
}
