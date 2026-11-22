/**
 * Unsettled defaults live here. Change this file when product defaults change.
 */
export const DEFAULTS = {
  documentVersion: 1,
  untitled: "Untitled",
  pageName: "Page 1",
  frameName: "Frame 1",
  frameWidth: 800,
  frameHeight: 600,
  frameFill: "#ffffff",
  fill: "#4A90D9",
  stroke: "#222222",
  strokeWidth: 1,
  opacity: 1,
  cornerRadius: 0,
  rotation: 0,
  fontFamily: "sans-serif",
  fontSize: 16,
  fontWeight: 400,
  textFill: "#222222",
  textContent: "Text",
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
} as const;

export const FILE_EXTENSION = ".design.json";
export const TOOL_NAME = "local-design";
export const TOOL_VERSION = "0.1.0";
