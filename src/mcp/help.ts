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
  "comic",
  "components",
] as const;

export type HelpTopic = (typeof HELP_TOPICS)[number];

const TOPICS: Record<HelpTopic, string> = {
  comic: `Comic shapes: add a path with shape instead of d; d is rebuilt from the shape and width/height (resizing regenerates it; writing d by hand drops shape). Kinds: rays {count 16, spread 0–1 (0.5), inner 0–1, rotation} — light rays reaching the box corners; speedLines {count 72, inner 0–1 (0.55, where lines stop), jitter, thickness, seed} — 集中線 converging on the center; burst {points 12, inner 0.7, jitter 0.2, rotation, seed} — star explosion; sparkle {pinch 0.25} — four-point twinkle; bubble {body ellipse|box, radius, tailX, tailY (node-local tail tip, may be outside the box), tailWidth} — speech bubble merged with its tail so one stroke runs around both. rays/speedLines overflow the box on purpose: put them in a clip group with the frame-sized rect first. Fills: {type:"pattern", kind dots|lines|grid, color, background?, size 12, weight 0–1, angle 45} (screen tone, tiles in node space) and {type:"noise", color, amount 0.35, scale 2, seed}. Brush strokes: widthProfile [0.2,1,0.3] on a path multiplies strokeWidth from start to end (linear), strokeLineCap round adds round ends.`,
  components: `Components: set component:true on a group to make it a master. Add {type:"group", instanceOf:<master id>, x, y, overrides?} to place an instance; its children are copied from the master on every edit, so changing the master updates every instance at once. overrides are patches keyed by a master descendant's id or name, e.g. {"hat":{"fill":"#ff0000"},"cape":{"visible":false}}; unknown keys or names error. Instance children have ids <instance id>~<master child id> and are locked; edit the master or the overrides instead. Masters can live in a frame you do not export. Nested instances are fine; cycles error. Detach in the editor (or patch instanceOf:null) keeps the current children.`,
  layout: `align_nodes {ids, align: left|center|right|top|middle|bottom, relativeTo: auto|parent|selection} moves siblings by their drawn box (text = glyph ink after rotation/scale; stroke and effects ignored). auto aligns one node to its parent (frame or group box) and several to their union. distribute_nodes {ids, axis: horizontal|vertical, gap?} evens the gaps (outer two stay; 3+ nodes) or packs with a fixed gap. export_review {frameId, sizes (default 640w,320w,160w), grayscale (default true)} returns one image with the frame at those sizes plus a grayscale copy, and the export warnings: check titles still read at 160w and the gray copy still separates subject from background. create_document template "Game icon 512" / "App Store 1024" makes a square icon frame; the editor shows a 4% safe-area guide on those sizes, the same inset near_edge uses. Export warnings: near_edge/off_center (layout), text_overflow {id, box, overflow:{left,top,right,bottom}} when text (with stroke/outerStroke) crosses the frame edge, low_contrast {id, ratio, text, background, box} when no boundary from fill to stroke to rings to what is painted behind the text reaches WCAG 3:1. export_review also returns decor_all/decor_largest for outlined groups. contact_sheet {path, paths?, frameIds?, cellSize (default 160w), columns (default up to 6), grayscale?} shows up to 48 frames as one grid image with warnings per frame; compare a set of icons or thumbnails in one look. The editor lists the same warnings in the property panel; click one to select the node.`,
  compositing: `Soft mask: a group with mask:"alpha" (or "luminance") uses its first child as the mask and does not paint it. Give that child a gradient fill such as {type:"linear",angle:90,stops:[{offset:0.5,color:"#ffffffff"},{offset:1,color:"#ffffff00"}]} to fade the rest out; luminance uses brightness (black hides). mask wins over clip; bounds follow the mask child like clip. Color grading: adjust {brightness -1..1, contrast -1..1, saturation -1..1 (-1 = gray), hue degrees, tint {color, amount 0..1}} on any node or group (applied after its effects) or on a frame via add_frame/update_frame (grades the background too). Frame vignette {amount 0..1, size 0..1 where darkening starts (default 0.5), color (default black)} darkens the corners on top of everything. Images: fit "fill" (stretch, default) | "cover" (fill the box, crop) | "contain" (letterbox), cornerRadius rounds the corners.`,
  text: `Text nodes: content (\\n = new line), fontFamily, fontSize, fontWeight, textAlign left|center|right (aligns lines to each other), letterSpacing (px), lineHeight (multiple of fontSize, default 1.2), textPath {d, startOffset 0–1} puts glyphs on a local path (textAlign picks the anchor). width/height are measured by resvg on save and export (glyph ink box, no stroke) and drive selection, rotation pivot, effects, ids export, and layout warnings; you cannot set them. Stroke is drawn behind the fill: strokeAlign center shows strokeWidth/2 outside the glyph, outside shows the full strokeWidth, inside keeps it within the glyph. Extra rings: effects [{type:"outerStroke", width, color}] (width from the glyph edge; stack several for double outlines). Fonts: system fonts plus .ttf/.otf/.ttc in the document folder, its fonts/ folder, and assetRoots (use the font's family name in fontFamily).`,
  coordinates: `${COORDINATE_SYSTEM} ${STROKE_DEFAULT_HELP} Path d with x=116..396 reports width 280. Line endpoints set the box from the segment, not from the origin. Clip groups report the clipped mask box.`,
  gradients: `fill/stroke: hex (#RRGGBBAA is translucent), null, or a gradient. Linear: {type:"linear", angle, stops} (0=left→right, 90=top→bottom) or x1,y1,x2,y2 in 0–1. Radial: {type:"radial", cx, cy, r, stops}. Hard edge: two stops at the same offset, e.g. {offset:0.4,color:"#ffffff"} then {offset:0.4,color:"#ffffff00"}.`,
  effects: `effects: dropShadow {x,y,blur,spread?,color,opacity?}, outerGlow {blur,spread?,color,opacity?}, innerShadow, innerGlow, layerBlur {blur}, outerStroke {width,color,opacity?,join?} (solid ring behind text/shapes, width from the edge). dropShadow/outerGlow work on clip groups, including inside an outlined parent. blendMode: multiply|screen|overlay|...`,
  shine: `Clipped highlight: add a clip group (first child = mask) with a linear/radial fill. Hard shine uses duplicate stop offsets. Put highlights on role:"decor" so they skip outline and seams. Do not mark the body decor.`,
  clip: `clip:true on a group: first child is the clip path and is not painted. Nothing draws outside it. Outer outline of a parent is the union silhouette, painted behind children.`,
  outline: `Group outline is a filled ring outside each visible part (same holes as before: boolean-subtract interiors stay seam-only; open shackle/handle bays keep a thick ring). Overlapping sibling interiors are subtracted so a ring cannot show through translucent glass. outline.detail draws seams on inner part edges; outline.detailWidth is seam width. seam:false skips that part's seams only (outer ring stays). role:"decor" skips outline, seams, and the union. If outline.detail is off, a seam patch has no visual effect and update_nodes warns.`,
  responses: `Editing tools return {ids:[{id,parent}], warnings} by default. add/group/duplicate/delete include nested child ids. update_nodes returns only the patched ids. Pass return:"full" for compact nodes (no childIds+children together). JSON is compact: no indent, defaults omitted, floats to 2 decimals. Unknown keys error with a suggestion (fil→fill, colour→color). get_node uses id; ungroup_node uses id; export selection uses ids.`,
  export: `export_png size and export_all sizes use Figma-style specs: 2x, 0.5x, 64w, 128h (default 1x / 1x,2x). One uniform scale; SVG ignores size. preset fills size/sizes: "Roblox 512" = 512w, "App Store 1024" = 1024w (exact on a square frame), "1x, 2x" (export_all only); explicit size/sizes win. ids/nodeIds crop PNG and SVG to the selection visual bounds (union in frame space, including group transforms, rotation, stroke, effects, outline), not the frame; frame fill is omitted. Pattern {name}@{size}.{ext} ({scale} is the numeric scale). Duplicate output names error. Layout warnings {code:"near_edge"|"off_center", contentBounds:[x0,y0,x1,y1], dx, dy, suggest} plus text_overflow and low_contrast (help topic layout) and unchangedSincePrevious when the output hash matches. Image src: data URL or a path in the document folder; export also allows assetRoots and LOCAL_DESIGN_ASSET_ROOTS. file: and remote http(s) images are rejected on export. export_png also returns a 256px-wide preview image (alpha kept) after the JSON.`,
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
