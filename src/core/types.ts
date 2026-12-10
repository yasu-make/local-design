export type NodeType = "rect" | "ellipse" | "line" | "path" | "text" | "image" | "group";

export type StrokeAlign = "inside" | "center" | "outside";
export type StrokeLineJoin = "miter" | "round" | "bevel";
export type StrokeLineCap = "butt" | "round" | "square";
export type BooleanOp = "union" | "subtract" | "intersect" | "exclude";
export type NodeRole = "shape" | "decor";
export type BlendMode =
  | "normal"
  | "multiply"
  | "screen"
  | "overlay"
  | "darken"
  | "lighten"
  | "color-dodge"
  | "color-burn"
  | "hard-light"
  | "soft-light"
  | "difference"
  | "exclusion"
  | "hue"
  | "saturation"
  | "color"
  | "luminosity";
export type ReorderTo = "forward" | "backward" | "front" | "back" | "index";
export type ReorderAction =
  | { to: Exclude<ReorderTo, "index"> }
  | { to: "index"; index: number };
export type ReturnMode = "ids" | "full";

export type DesignWarning =
  | {
      code: "off_center";
      /** Set when one node (not the whole content) narrowly misses the frame center. */
      id?: string;
      contentBounds: [number, number, number, number];
      dx: number;
      dy: number;
      suggest: { id: string; patch: { x?: number; y?: number } };
    }
  | {
      code: "near_edge";
      contentBounds: [number, number, number, number];
      dx: number;
      dy: number;
      suggest: { id: string; patch: { x?: number; y?: number } };
    }
  | {
      /** Text (with stroke and outer rings) crosses the frame edge. overflow is px past each edge. */
      code: "text_overflow";
      id: string;
      box: [number, number, number, number];
      overflow: { left: number; top: number; right: number; bottom: number };
    }
  | {
      /** Text edge color is too close to the background behind it (WCAG contrast ratio). */
      code: "low_contrast";
      id: string;
      ratio: number;
      text: string;
      background: string;
      box: [number, number, number, number];
    }
  | { code: "decor_all"; id: string }
  | { code: "decor_largest"; id: string; childId: string }
  | { code: "seam_no_effect"; id: string }
  /** No loaded font has this family name, so the text is drawn in Inter. */
  | { code: "font_missing"; id: string; fontFamily: string; message: string }
  /** A variable font: resvg draws only its default instance, at `weight`. */
  | { code: "font_variable"; id: string; fontFamily: string; weight: number; message: string };

export interface ColorStop {
  offset: number;
  color: string;
}

export interface LinearGradient {
  type: "linear";
  /** Degrees. 0 = left to right, 90 = top to bottom. Ignored when x1..y2 are set. */
  angle?: number;
  /** objectBoundingBox 0–1. */
  x1?: number;
  y1?: number;
  x2?: number;
  y2?: number;
  stops: ColorStop[];
}

export interface RadialGradient {
  type: "radial";
  /** objectBoundingBox 0–1, default 0.5. */
  cx?: number;
  cy?: number;
  r?: number;
  fx?: number;
  fy?: number;
  stops: ColorStop[];
}

/** Repeating screen tone: dots (網点), lines (斜線 with angle), or a grid. Tiles in the node's local space. */
export interface PatternPaint {
  type: "pattern";
  kind: "dots" | "lines" | "grid";
  color: string;
  /** Behind the marks. Default transparent. */
  background?: string | null;
  /** Tile size in px. Default 12. */
  size?: number;
  /** 0–1: dot diameter or line thickness as a fraction of the tile. Default 0.5 (dots) / 0.3 (lines). */
  weight?: number;
  /** Degrees. Default 45 for dots and lines. */
  angle?: number;
}

/** Base color with film-grain style noise (feTurbulence) overlaid. */
export interface NoisePaint {
  type: "noise";
  color: string;
  /** 0–1 grain strength. Default 0.35. */
  amount?: number;
  /** Grain size in px. Default 2. */
  scale?: number;
  seed?: number;
}

/** Solid hex (`#RGB` / `#RRGGBB` / `#RRGGBBAA`), a gradient, a pattern, noise, or no paint. */
export type Paint = string | LinearGradient | RadialGradient | PatternPaint | NoisePaint | null;

export interface DropShadowEffect {
  type: "dropShadow";
  x: number;
  y: number;
  blur: number;
  spread?: number;
  color: string;
  opacity?: number;
}

export interface OuterGlowEffect {
  type: "outerGlow";
  blur: number;
  spread?: number;
  color: string;
  opacity?: number;
}

export interface InnerShadowEffect {
  type: "innerShadow";
  x: number;
  y: number;
  blur: number;
  spread?: number;
  color: string;
  opacity?: number;
}

export interface InnerGlowEffect {
  type: "innerGlow";
  blur: number;
  spread?: number;
  color: string;
  opacity?: number;
}

export interface LayerBlurEffect {
  type: "layerBlur";
  blur: number;
}

/** Extra solid ring outside the node edge (text glyphs or shape), drawn behind it. Stack several for double outlines. */
export interface OuterStrokeEffect {
  type: "outerStroke";
  /** Distance from the node edge to the ring's outer edge. */
  width: number;
  color: string;
  opacity?: number;
  join?: StrokeLineJoin;
}

export type Effect =
  | OuterStrokeEffect
  | DropShadowEffect
  | OuterGlowEffect
  | InnerShadowEffect
  | InnerGlowEffect
  | LayerBlurEffect;

/** Color grading. 0 / absent = unchanged. Applied after effects, so shadows are graded too. */
export interface ColorAdjust {
  /** -1..1, adds to every channel. */
  brightness?: number;
  /** -1..1, scales around mid gray (1 = double). */
  contrast?: number;
  /** -1..1, -1 = grayscale, 1 = double saturation. */
  saturation?: number;
  /** Hue rotation in degrees. */
  hue?: number;
  /** Mix every pixel toward a color, keeping alpha. amount 0..1. */
  tint?: { color: string; amount: number } | null;
}

/** Darkens (or tints) the frame corners, drawn over everything. */
export interface Vignette {
  /** 0..1 opacity of the color at the corners. */
  amount: number;
  /** 0..1 radius (fraction of the frame half-diagonal) where darkening starts. Default 0.5. */
  size?: number;
  color?: string;
}

export type ImageFit = "fill" | "cover" | "contain";
export type GroupMask = "alpha" | "luminance";

export interface Outline {
  stroke: Paint;
  strokeWidth: number;
  strokeLineJoin?: StrokeLineJoin;
  /** When true, also stroke structural children so seams inside the silhouette get a line. */
  detail?: boolean;
  /** Seam stroke width. Defaults to about one third of strokeWidth. */
  detailWidth?: number;
}

export interface BaseNode {
  id: string;
  name: string;
  type: NodeType;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  scaleX?: number;
  scaleY?: number;
  opacity: number;
  visible: boolean;
  locked: boolean;
  strokeAlign?: StrokeAlign;
  strokeLineJoin?: StrokeLineJoin;
  strokeLineCap?: StrokeLineCap;
  effects?: Effect[];
  /** Local rotation/scale pivot. Default is the content center (path `d` bounds, group children). */
  pivotX?: number;
  pivotY?: number;
  /** `seam: false` skips seams only. `role: "decor"` skips outline, seams, and the union silhouette. */
  seam?: boolean;
  role?: NodeRole;
  blendMode?: BlendMode;
  adjust?: ColorAdjust | null;
  /** Style token bindings, written into the real properties on every commit (core/style.ts). */
  use?: StyleUse;
}

export interface RectNode extends BaseNode {
  type: "rect";
  fill: Paint;
  stroke: Paint;
  strokeWidth: number;
  cornerRadius: number;
}

export interface EllipseNode extends BaseNode {
  type: "ellipse";
  fill: Paint;
  stroke: Paint;
  strokeWidth: number;
}

export interface LineNode extends BaseNode {
  type: "line";
  fill: null;
  stroke: Paint;
  strokeWidth: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

/** Parametric comic shapes. `d` is regenerated from these and the node's width/height. */
export type ShapeSpec =
  | { kind: "rays"; count?: number; spread?: number; inner?: number; rotation?: number }
  | { kind: "speedLines"; count?: number; inner?: number; jitter?: number; thickness?: number; seed?: number }
  | { kind: "burst"; points?: number; inner?: number; jitter?: number; rotation?: number; seed?: number }
  | { kind: "sparkle"; pinch?: number }
  | {
      kind: "bubble";
      body?: "ellipse" | "box";
      /** Corner radius as a fraction of the short side (box body). */
      radius?: number;
      tailX?: number;
      tailY?: number;
      tailWidth?: number;
    };

export interface PathNode extends BaseNode {
  type: "path";
  d: string;
  fill: Paint;
  stroke: Paint;
  strokeWidth: number;
  shape?: ShapeSpec;
  /**
   * Stroke width multipliers from start to end of each subpath (linear in between),
   * e.g. [0.2, 1, 0.3] for a brush stroke that swells in the middle.
   */
  widthProfile?: number[];
}

export type TextAlign = "left" | "center" | "right";

/** auto-width (default): the box follows the glyphs. fixed-width: `width` is set and lines wrap to it. */
export type TextAutoResize = "auto-width" | "fixed-width";

export interface TextPathSpec {
  /** Path in the text node's local coordinates. Glyphs sit on this line. */
  d: string;
  /** 0–1 along the path where the text anchor sits. Default 0 (or 0.5 with textAlign center). */
  startOffset?: number;
}

/** Measured by resvg on save/export. Read-only; recomputed when `key` no longer matches. */
export interface TextMetrics {
  key: string;
  /** Ink box in local space: [minX, minY, maxX, maxY], without stroke. */
  box: [number, number, number, number];
  /** Per-line x offset that implements textAlign. */
  lineX: number[];
  /**
   * Per line, pieces drawn as their own text runs at x (added to lineX). Set when a line needs
   * another font for some characters, or when the fontFamily is missing and Inter stands in.
   */
  runs?: TextRun[][];
  /** Lines as drawn when the text wraps (fixed-width): the content split at line breaks and wrap points. */
  lines?: string[];
}

export interface TextRun {
  text: string;
  x: number;
  fontFamily: string;
}

export interface TextNode extends BaseNode {
  type: "text";
  content: string;
  fontFamily: string;
  fontSize: number;
  fontWeight: number;
  fill: Paint;
  stroke: Paint;
  strokeWidth: number;
  textAlign?: TextAlign;
  /** Extra px between letters (negative tightens). */
  letterSpacing?: number;
  /** Line height as a multiple of fontSize. Default 1.2. */
  lineHeight?: number;
  textAutoResize?: TextAutoResize;
  textPath?: TextPathSpec | null;
  metrics?: TextMetrics;
}

export interface ImageNode extends BaseNode {
  type: "image";
  src: string;
  fill: null;
  stroke: Paint;
  strokeWidth: number;
  /** fill stretches (default), cover crops to fill the box, contain letterboxes. */
  fit?: ImageFit;
  cornerRadius?: number;
}

export interface GroupNode extends BaseNode {
  type: "group";
  children: DesignNode[];
  fill: null;
  stroke: null;
  strokeWidth: number;
  /** Stroke around the union silhouette of visible children. */
  outline?: Outline | null;
  /** When true, the first child clips (masks) the remaining children and is not painted. */
  clip?: boolean;
  /**
   * Soft mask: the first child is not painted; its alpha ("alpha") or brightness ("luminance")
   * sets how visible the other children are. A gradient fill fades them out. Wins over clip.
   */
  mask?: GroupMask | null;
  /** Master component: instances copy these children. */
  component?: boolean;
  /** Instance of a master group id; children are regenerated from it. */
  instanceOf?: string | null;
  /** Per-instance patches keyed by a master descendant's id or name. */
  overrides?: Record<string, Record<string, unknown>> | null;
}

export type DesignNode =
  | RectNode
  | EllipseNode
  | LineNode
  | PathNode
  | TextNode
  | ImageNode
  | GroupNode;

export interface Frame {
  id: string;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  fill: string | null;
  children: DesignNode[];
  adjust?: ColorAdjust | null;
  vignette?: Vignette | null;
}

export interface Page {
  id: string;
  name: string;
  frames: Frame[];
}

/** Hex color, or the name of a color token. */
export type ColorRef = string;

export interface OutlineToken {
  width: number;
  color: ColorRef;
}

export interface GlowToken {
  color: ColorRef;
  blur: number;
  spread?: number;
  opacity?: number;
}

/** Document-level style tokens shared by every frame. */
export interface StyleTokens {
  colors?: Record<string, string>;
  outlines?: Record<string, OutlineToken>;
  glows?: Record<string, GlowToken>;
}

export type StyleKind = "colors" | "outlines" | "glows";

/** Token names a node takes its fill, stroke, outline, or outer glow from. */
export interface StyleUse {
  fill?: string;
  stroke?: string;
  outline?: string;
  glow?: string;
}

/** Merges into a node's bindings; a null value unbinds that key. */
export type StyleUsePatch = { [K in keyof StyleUse]?: string | null };

/** Merges into the tokens; a null value deletes that token. */
export interface StylePatch {
  colors?: Record<string, string | null>;
  outlines?: Record<string, OutlineToken | null>;
  glows?: Record<string, GlowToken | null>;
}

export interface DesignDocument {
  version: number;
  name: string;
  revision: number;
  style?: StyleTokens;
  pages: Page[];
}

export interface NodePatch {
  id: string;
  [key: string]: unknown;
}

export interface ExportOptions {
  frameId?: string;
  nodeIds?: string[];
  /** Figma-style size: `2x`, `0.5x`, `64w`, `128h`. */
  size?: string;
  transparent?: boolean;
  outPath: string;
}

export interface BatchExportOptions {
  outDir: string;
  formats?: Array<"png" | "svg">;
  /** Figma-style sizes: `2x`, `0.5x`, `64w`, `128h`. */
  sizes?: string[];
  frameIds?: string[];
  /** Tokens: {name} {id} {size} {scale} {ext} {index} */
  pattern?: string;
  transparent?: boolean;
  /** Extra directories CLI/MCP export may read images from. The HTTP asset route ignores this. */
  assetRoots?: string[];
  /** CLI/MCP overwrite existing files. HTTP export uses confirmation instead. */
  overwrite?: boolean;
}

export interface FrameInput {
  name?: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  fill?: string | null;
  adjust?: ColorAdjust | null;
  vignette?: Vignette | null;
}

export interface CreateDocumentOptions {
  name?: string;
  /** Frame to create. `false` creates a page with no frames. */
  frame?: FrameInput | false;
}

/** "parent" (frame or group box) or a sibling's name or id. */
export type PlacementRef = string;
/** An edge placement: align to a ref, or a number = inset from the same parent edge. */
export type EdgeRef = PlacementRef | number;
export type XPlacement = { center: PlacementRef } | { left: EdgeRef } | { right: EdgeRef };
export type YPlacement =
  | { middle: PlacementRef }
  | { top: EdgeRef }
  | { bottom: EdgeRef }
  | { below: PlacementRef; gap: number }
  | { above: PlacementRef; gap: number };

/** Top-level add_nodes input: x/y may be a placement resolved against drawn (ink) boxes after measuring. */
export type PlacedNodeInput = Omit<AddNodeInput, "x" | "y"> & { x?: number | XPlacement; y?: number | YPlacement };

export interface AddNodeInput {
  type: NodeType;
  parentId?: string;
  name?: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  rotation?: number;
  scaleX?: number;
  scaleY?: number;
  opacity?: number;
  visible?: boolean;
  locked?: boolean;
  fill?: Paint;
  stroke?: Paint;
  strokeWidth?: number;
  strokeAlign?: StrokeAlign;
  strokeLineJoin?: StrokeLineJoin;
  strokeLineCap?: StrokeLineCap;
  cornerRadius?: number;
  d?: string;
  shape?: ShapeSpec;
  widthProfile?: number[];
  content?: string;
  fontFamily?: string;
  fontSize?: number;
  fontWeight?: number;
  textAlign?: TextAlign;
  letterSpacing?: number;
  lineHeight?: number;
  textAutoResize?: TextAutoResize;
  textPath?: TextPathSpec | null;
  src?: string;
  x1?: number;
  y1?: number;
  x2?: number;
  y2?: number;
  effects?: Effect[];
  outline?: Outline | null;
  clip?: boolean;
  mask?: GroupMask | null;
  component?: boolean;
  instanceOf?: string | null;
  overrides?: Record<string, Record<string, unknown>> | null;
  adjust?: ColorAdjust | null;
  fit?: ImageFit;
  children?: AddNodeInput[];
  pivotX?: number;
  pivotY?: number;
  seam?: boolean;
  role?: NodeRole;
  blendMode?: BlendMode;
  use?: StyleUsePatch | null;
}
