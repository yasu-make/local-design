/**
 * Product defaults. New nodes created via MCP/CLI have no stroke unless given.
 */
export const DEFAULTS = {
  documentVersion: 1,
  untitled: "Untitled",
  untitledFile: "Untitled.design.json",
  pageName: "Page 1",
  frameName: "Frame 1",
  frameWidth: 800,
  frameHeight: 600,
  frameFill: "#ffffff",
  frameGap: 40,
  recentLimit: 8,
  /** Used when x/y are omitted. Local origin = parent origin. */
  nodeX: 0,
  nodeY: 0,
  nodeWidth: 120,
  nodeHeight: 80,
  fill: "#4A90D9",
  /** Suggested stroke color for UI drawing tools. MCP/CLI do not apply this unless set. */
  stroke: "#222222",
  strokeWidth: 1,
  cornerRadius: 0,
  /** Default node values: new nodes start with them, the schema fills in the ones a file may omit, and MCP responses leave them out. */
  node: {
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    opacity: 1,
    visible: true,
    locked: false,
    strokeAlign: "center",
    strokeLineJoin: "miter",
    strokeLineCap: "butt",
    effects: [],
    clip: false,
    outline: null,
    seam: true,
    role: "shape",
    blendMode: "normal",
  },
  /** Default effect values: the schema fills them in and MCP responses leave them out. */
  effect: { spread: 0, opacity: 1 },
  fontFamily: "Inter, sans-serif",
  fontSize: 16,
  /** Provisional (仮): fontSize limits for corner scaling and the size field. The schema only needs > 0. */
  textFontSizeRange: { min: 1, max: 1000 },
  fontWeight: 400,
  textFill: "#222222",
  textContent: "Text",
  duplicateOffset: 24,
  exportPattern: "{name}@{size}.{ext}",
  nodeNames: {
    rect: "Rectangle",
    ellipse: "Ellipse",
    line: "Line",
    path: "Path",
    text: "Text",
    image: "Image",
    group: "Group",
    node: "Node",
  },
  serverHost: "127.0.0.1",
  serverPort: 4173,
  autosaveMs: 400,
  watchDebounceMs: 150,
  /** Allowed pixel-diff ratio (0–1) between canvas and export anti-aliasing. */
  pixelDiffThreshold: 0.04,
  /** Per-pixel match tolerance (0–1). */
  pixelMatchTolerance: 0.1,
  /**
   * Effects (blur/shadow/glow) rasterize slightly differently in the browser vs resvg.
   * Feature render tests use this looser ratio.
   */
  effectPixelDiffThreshold: 0.08,
  /** Palette size when tracing a bitmap into paths. */
  vectorizeColors: 8,
  vectorizeColorsMin: 2,
  vectorizeColorsMax: 32,
  /**
   * Trace detail. Higher keeps more vertices; lower simplifies more.
   * Default is enough for flat-color icons.
   */
  vectorizeDetail: 4,
  vectorizeDetailMin: 0.2,
  vectorizeDetailMax: 20,
  /** Curve-fit strength. 0 keeps polygons; higher smooths traced strokes. */
  vectorizeSmooth: 2,
  vectorizeSmoothMin: 0,
  vectorizeSmoothMax: 8,
} as const;

/** Inter 4.1 static faces in fonts/: export draws with them, and the editor loads them from /fonts/. */
export const BUNDLED_INTER_FACES = [
  { file: "Inter-Regular.ttf", weight: 400 },
  { file: "Inter-Bold.ttf", weight: 700 },
  { file: "Inter-ExtraBold.ttf", weight: 800 },
] as const;

export const FILE_EXTENSION = ".design.json";
export const TOOL_NAME = "local-design";
export const TOOL_VERSION = "0.2.0";

/** Header the editor sends on every /api request. */
export const API_TOKEN_HEADER = "x-local-design-token";
/** Query fallback for GET requests that cannot set headers (EventSource, <image>). */
export const API_TOKEN_QUERY = "token";
/** Injected onto window in the served editor HTML. */
export const API_TOKEN_GLOBAL = "__LOCAL_DESIGN_TOKEN__";

export const OUTSIDE_WORKSPACE_ERROR = "Path is outside the server workspace";

export const COORDINATE_SYSTEM = `Coordinate system: origin is the top-left of the parent (frame or group). Node x,y is the position of the node's local origin in parent space. Default x,y is 0,0 so omitted positions are not offset. Path d and line x1,y1,x2,y2 are in the node's local coordinates (relative to x,y), not frame coordinates. Node width/height is the selection box and does not clip paint; strokes may extend outside it.`;

export const STROKE_DEFAULT_HELP =
  "New nodes have stroke: null (no stroke) unless you set stroke. This is the same for every node type, including path and line. A line or unfilled path is invisible until stroke is set. strokeWidth defaults to 1 and is unused while stroke is null.";
