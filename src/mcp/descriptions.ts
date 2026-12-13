/** Server instructions: Claude Code shows these even while the tool list is deferred. */
export const SERVER_INSTRUCTIONS =
  "To draw a new icon or design, call create_design (mcp__local-design__create_design) once: it creates the document, adds nodes, and exports. Its ops take the arguments of create_document, add_nodes, and export_png without path, so load those three tools with it. Use the other tools to edit an existing document.";

export const TOOL_DESCRIPTIONS = {
  create_document:
    "Create a JSON document (to also add nodes and export, use create_design). frame sets the first artboard (fill null = transparent). frame:false creates no frames. template: Blank (800x600 white), Game icon 512 (512x512 transparent), App Store 1024 (1024x1024 white); frame fields override it. path gets .design.json if missing; use the returned path.",
  open_document: "Load a document from disk.",
  get_editor_selection: "Read frameId, selected node ids, unsaved state and updatedAt (Unix ms) for windows sharing this document, newest first. Empty when sharing is off. Check before editing the user's selection. Wait for unsaved edits and clarify ambiguous windows.",
  list_frames: "List frames (artboards).",
  list_nodes: "List nodes, optionally in one frame.",
  get_node: "Get one node by id.",
  add_nodes:
    'Add nodes to a frame or group (new document + export: use create_design). Returns {ids:[{id,parent,type,x,y,width,height}], warnings} (sizes measured); return:"full" for nodes. Coordinates: parent origin top-left; x,y is local origin (default 0,0). Top-level x/y also take placements by drawn box (text = glyph ink): x {center|left|right: "parent" or sibling name}, y {middle|top|bottom: same} or {below|above: sibling name, gap}; left/right/top/bottom also take a number = inset from that parent edge (y:{top:370}); names from the same call work. Use x:{center:"parent"} to center text; path d and line x1..y2 are local. New stroke is null. Omit group/path width/height to size from content. Image src: data URL or a path in the document folder. Text width/height are measured from the glyphs; textAutoResize "fixed-width" + width wraps lines (help topic text). Groups: clip (hard), mask "alpha"/"luminance" (soft, first child), component:true (master) / instanceOf + overrides. adjust grades colors. Images: fit cover/contain, cornerRadius. path shape {kind: rays|speedLines|burst|sparkle|bubble} builds comic shapes; widthProfile tapers strokes; fill pattern/noise. See help topics coordinates, gradients, effects, shine, clip, outline, text, compositing, comic, components.',
  update_nodes:
    'Patch nodes by id: {id, patch:{...}} or flat {id, x, fill}. Same coordinates and x/y placements as add_nodes. Unknown keys error with a suggestion. Default {ids, warnings} of patched nodes only; return:"full" for nodes. Cannot change type. Patching d or line endpoints recomputes width/height; patching a shape path\'s width/height/shape rebuilds d. Patching a component master updates its instances.',
  delete_nodes: "Delete nodes by ids. Returns {ids, warnings} including nested children.",
  group_nodes: "Group sibling nodes. Set outline/clip on the group afterwards.",
  ungroup_node: "Replace a group with its children. Pass id of the group.",
  duplicate_nodes: "Deep-copy nodes (new ids) and offset them. Default offset 24,24.",
  boolean_op:
    "Combine siblings into one path: union, subtract, intersect, exclude. First id keeps fill and z-index. Optional radius rounds corners in place.",
  reorder_nodes: "Change z-order: forward, backward, front, back, or index.",
  align_nodes:
    'Align sibling nodes by their drawn box (text = glyph ink, after rotation/scale; no stroke/effects): left, center, right, top, middle, bottom. relativeTo "parent" (frame or group box), "selection" (union of ids), or "auto" (default: parent for one node, selection for several).',
  distribute_nodes:
    "Space sibling nodes evenly along horizontal or vertical by their drawn boxes. Without gap the outermost two stay put (3+ nodes); with gap they are packed from the first node with that spacing.",
  export_review:
    "Render one frame at small sizes side by side (default 640w, 320w, 160w) plus a grayscale copy, and return it as one image with the frame warnings (export warnings plus decor_all/decor_largest). Use it to judge a thumbnail at the size people see it. outPath also writes the PNG.",
  contact_sheet:
    "Render many frames as small tiles in one image (label under each) with each frame's warnings. path plus optional paths for more documents; frameIds (default every frame, in order); cellSize per tile (default 160w); columns (default up to 6); grayscale adds a gray copy under each row. Up to 48 frames. A frame that fails keeps its tile and gets an error field. outPath also writes the PNG.",
  vectorize_image:
    "Trace an image node into a group of filled path layers (same bounds). colors: palette size 2–32 (default 8). detail: 0.2–20, higher keeps more vertices (default 4). smooth: 0–8, higher fits smoother curves (default 2). Lower colors, detail, or smooth reduces size. Anti-aliased edges use 50% coverage; glow is not merged into outlines. removeBackground drops the corner color (default false). Fails if the result is too large; try fewer colors or lower detail. Image src: data URL or a path in the document folder.",
  add_frame: "Add a frame. Defaults 800x600 and #ffffff. adjust grades the whole frame; vignette darkens the corners (help topic compositing).",
  update_frame: "Patch a frame by id: name, x, y, width, height, fill, adjust, vignette (null removes).",
  export_png:
    "Export PNG (create + add + export: use create_design). size is Figma-style 2x / 0.5x / 64w / 128h (default 1x), uniform scale, returns width/height/scale. preset Roblox 512 (512w) or App Store 1024 (1024w); size overrides it. ids crops to the selection visual bounds (stroke/effects/group transforms), not the frame. warnings: near_edge, off_center, text_overflow (text crosses the frame edge), low_contrast (text vs what is behind it, WCAG ratio < 3). unchangedSincePrevious: file hash unchanged. preview (px wide, max 256) adds a preview image; without it only JSON returns. Check once with preview:128 and fix warnings once.",
  export_svg:
    "Export SVG. Size does not affect SVG. ids crops to the selection visual bounds, not the frame. warnings: near_edge, off_center, text_overflow, low_contrast. unchangedSincePrevious is true when the file hash matches.",
  export_all:
    "Batch-export frames. formats default png; sizes default [1x, 2x] (2x / 0.5x / 64w / 128h). preset Roblox 512, App Store 1024, or 1x, 2x; sizes overrides it. SVG is one file per frame, size ignored. Pattern {name}@{size}.{ext}. Duplicate filenames error. Each file has unchangedSincePrevious.",
  set_style:
    'Merge document style tokens: colors {name:"#hex"}, outlines {name:{width,color}}, glows {name:{color,blur,spread?,opacity?}} (color = hex or color token). null deletes (errors if still used). Bind nodes with add_nodes/update_nodes use {fill,stroke,outline,glow}. Returns {style, changed} (node ids whose values changed). help topic style.',
  get_style: "Style tokens with the ids of nodes using each (missing lists bindings to absent tokens).",
  check_set:
    "Check a set of icons for consistency: every frame of every document is one item. Flags off_palette colors (palette = color tokens + palette), outline_width far from the set median, and silhouette_size far from the median. Reads only. help topic style.",
  create_design:
    'Draw a new icon or design from scratch and export PNG/SVG in one call (create + add nodes + export). ops [{op, ...that tool\'s arguments without path}], create_document first only (path gets .design.json if missing; result path is the file); later ops may use names instead of ids. Writes files only if every op succeeds, else {steps, error}. A last export_png with preview adds one image.',
  help: "Recipes for coordinates, gradients, effects, shine, clip, outline, responses, export, text, compositing, layout, comic, components, style. Omit topic for the list.",
} as const;
