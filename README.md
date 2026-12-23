# local-design

local-design is a vector design tool that runs on your own computer, in the spirit of Figma. The desktop app, browser editor, CLI and MCP server read and write the same `*.design.json` documents and export PNG and SVG. There is no cloud service, no account, and no telemetry.

The editor UI is in English. The CLI and browser editor require Node.js 20.19+ or 22.12+ (LTS).

## Desktop app

The packaged app includes Electron and its Node runtime. Open **Local Design.app** on macOS, **Local Design.exe** on Windows or **Local Design** on Linux. Keep the Windows and Linux folders intact. These are local development builds without publisher signing or notarization.

- Pick a template to go straight to the save dialog, or use Open to choose a `*.design.json` file. You can also pass a document path on the command line.
- Drop a `*.design.json` file to open it. Desktop edits the original. The browser saves an independent copy under [imports](SECURITY.md#local-http-server), without adjacent images or fonts. Use Open for documents with relative assets.
- Drop PNG, JPEG, GIF, WebP or SVG files on the canvas to embed them together.
- Home shows thumbnails of the first frame of up to eight recent files. Search by file or folder and press Enter to open the first match. Resume returns to the active canvas with its history.
- Cmd/Ctrl+Shift+N opens another window. Each window starts a private loopback server on a free port and closes it on exit. The app uses native dialogs on all three platforms.

For development, use Node.js 24 with npm 11 and run `npm ci` first.

```bash
npm run desktop                    # build and launch
npm run test:desktop               # exercise the desktop editor using a temporary file
npm run package:desktop            # current platform and architecture in artifacts/
node desktop/smoke.mjs --packaged  # test the resulting app
npm run package:desktop -- --all   # macOS arm64, Windows x64 and Linux x64 (run on macOS)
```

The first desktop build downloads Electron. Packaging installs production dependencies from the lockfile for each target, including its native resvg module.

### App icon

Open `desktop/Local Design.icon` in Apple Icon Composer. Edit the three SVG layers and save, then run `bash desktop/export-icon.sh` on a Mac with Xcode 26 or later. Commit the document and refreshed `desktop/icon.png` together. The script also writes light and dark previews to `artifacts/icons/`. Run `npm run package:desktop` to rebuild. On macOS 26 and later, packaging uses Xcode to compile the layered icon into `Assets.car`. Older Macs use ICNS. Windows and Linux builds use the static PNG export and require no Apple tools.

## Install from source

The package is not published to npm (`private: true`). Run it from a clone:

```bash
git clone https://github.com/yasu-make/local-design.git
cd local-design
npm ci
npm run build
```

After a build, the CLI entry point is `dist/cli/index.js`:

```bash
node dist/cli/index.js --help
npx tsx src/cli/index.ts --help   # from a source checkout, without building
```

## Start the editor

```bash
npm run dev
# or, after a build:
node dist/cli/index.js open ./example.design.json
```

Then open `http://127.0.0.1:4173/?file=/absolute/path/example.design.json`.

- Without `?file=`, the start screen lets you create a file (New) or open one with the system file dialog.
- The header shows the file name. Hover over it to see the full path.
- The file name menu lists the last 8 files you opened. The list is stored in your OS user config directory (`~/.config/local-design/recent.json` or the platform equivalent).
- When you switch files, the `?file=` parameter in the URL changes too, so reloading the page reopens the same document.
- Frames: the dropdown at the top of the layer panel shows the current frame and its position, such as 2/5. Click it, or press ↑/↓, to list every frame with its size. Press Enter to select a frame and Escape to close the list. The trash icon deletes a frame. Double-click the dropdown to rename the current frame. The + button next to the Frames heading adds a frame.
- Layers: click a row to select it. Shift+click selects every row from the last clicked row to this one. Cmd+click (Ctrl+click on Windows and Linux) adds a row or removes it from the selection.
- Canvas: dragging from inside the selection moves the selection, even where another node is in front. A click without moving selects the node under the pointer. Shift+click adds or removes a node. Cmd/Ctrl+click selects the deepest node, and Cmd/Ctrl+Shift+click adds or removes it.
- Number fields: drag a field's label left or right to change the value (Shift ×10, Alt ×0.1, Escape puts it back). While you drag, the pointer is locked, so the value keeps changing at the edge of the window.

## Canvas and layers

- Move a selection to within four screen pixels of a visible sibling or frame edge or center to snap. Coral guides and the bottom coordinate readout are editor overlays. Hold Alt/Option during a drag to bypass snapping, or switch off **Snap**. Shift constrains the movement to one axis.
- Shift+1 fits the frame. Shift+2 fits the selection. The fitted view follows window resizing until you pan or zoom manually.
- Use the chevron to collapse a group. Cmd/Ctrl+F searches layer names and types in the current frame, including collapsed groups. Enter selects and fits the first match. Escape closes search. Shift-click selects a range of visible rows. Select several rows to hide, show, lock or unlock them in one undo step.

## Live editing with an MCP client

1. Start the [MCP server](#mcp-setup) on the same computer under the same user account as the editor. Restart an older server after rebuilding so it advertises the new tool.
2. Open a document and click **Share with MCP** in the status bar. Select the layers you want the assistant to edit. Provide the document path to the client.
3. Ask the assistant to call `get_editor_selection` with that path. It returns a `windows` list with `frameId`, `ids`, `unsaved` and `updatedAt` per sharing window. Wait for pending edits before writing. Use `get_node` and `update_nodes` with the returned IDs.
4. The editor watches for changes even with sharing off. The bottom bar lists added, removed and edited layers from the latest external update. Click a changed name to jump to a layer that still exists. Undo reverts that update. When local edits conflict, **Reload** discards local changes and **Keep mine** overwrites the file.

Sharing is off by default. Toggle it off or return Home to stop sharing. This feature adds local selection context to MCP. The editor does not send a prompt to an AI provider or run a model.

## Start on Windows

1. Install [Node.js](https://nodejs.org) 20.19+ or 22.12+ (LTS).
2. Get the repository with `git clone`, or download the ZIP and extract it.
3. Double-click `start-windows.cmd`. The first run takes a few minutes because it runs `npm ci` and builds the app.
4. The editor opens in your browser.

- Documents are saved in `%USERPROFILE%\Documents\local-design` by default. Set the `LOCAL_DESIGN_WORKSPACE` environment variable to use another folder.
- To stop the server, close the console window.
- The server listens on `127.0.0.1` only, so other computers cannot connect to it.

## CLI

```bash
npx tsx src/cli/index.ts create ./icon.design.json --name Gem --width 512 --height 512 --fill none
npx tsx src/cli/index.ts add-frame ./icon.design.json --name 'Frame 2' --width 512 --height 512 --fill none
npx tsx src/cli/index.ts add-node ./icon.design.json --type rect --x 40 --y 40 --width 120 --height 80 --fill '#4A90D9'
npx tsx src/cli/index.ts add-node ./icon.design.json --type path --json '{"type":"path","d":"M 0 0 L 40 40","stroke":"#222222","strokeWidth":8,"strokeAlign":"outside"}'
npx tsx src/cli/index.ts duplicate ./icon.design.json <id> --dx 24 --dy 24
npx tsx src/cli/index.ts boolean ./icon.design.json union <id> <id> --radius 8
npx tsx src/cli/index.ts reorder ./icon.design.json <id> --to front
npx tsx src/cli/index.ts vectorize ./icon.design.json --node <id> --colors 8 --detail 4
npx tsx src/cli/index.ts export-all ./icon.design.json --out-dir ./out --formats png,svg --sizes 1x,2x --transparent --asset-root ./assets
npx tsx src/cli/index.ts open ./icon.design.json
```

After `npm run build`, you can replace `npx tsx src/cli/index.ts` with `node dist/cli/index.js`.

Templates:

- `create --template "Game icon 512"` makes a 512×512 transparent frame.
- `--template "App Store 1024"` makes a 1024×1024 white frame.
- `Blank` is the default, an 800×600 frame. `--width`, `--height`, and `--fill` override the template's values.
- MCP `create_document` also takes `template`, and the editor's New asks you to pick one.
- `create --no-frame` makes an empty page. Add a frame later with `add-frame`.

Icon-sized frames show a dashed safe-area guide 4% in from each edge. This is the same inset the `near_edge` warning uses. Turn the guide on or off with Safe area in the toolbar.

## MCP setup

The MCP server uses stdio. Run `npm run build` first, then point your client at `dist/mcp/index.js` (it starts in about 130 ms, against about 390 ms through `npx tsx`). Rebuild after you pull changes.

Claude Code (`~/.claude.json` or the project's `.mcp.json`) and Cursor (`~/.cursor/mcp.json`):

```json
{
  "mcpServers": {
    "local-design": {
      "command": "node",
      "args": ["/absolute/path/local-design/dist/mcp/index.js"],
      "env": {
        "LOCAL_DESIGN_ASSET_ROOTS": "/absolute/path/to/assets"
      }
    }
  }
}
```

For development, run the source without building:

```json
{
  "mcpServers": {
    "local-design": {
      "command": "npx",
      "args": ["tsx", "/absolute/path/local-design/src/mcp/index.ts"],
      "env": {
        "LOCAL_DESIGN_ASSET_ROOTS": "/absolute/path/to/assets"
      }
    }
  }
}
```

If your config still uses `npx tsx`, switch it to the `node dist/mcp/index.js` form above.

By default, editing tools return only `{ "ids": [{ "id", "parent", "type", "x", "y", "width", "height" }], "warnings" }`. Pass `return: "full"` to get the full node bodies.

`create_design` runs several tools on one document in one call. Each op takes the same arguments as the tool it names, without `path`. Later ops can refer to nodes by name. The document and export files are written only after every op succeeds, and missing folders are created. If an op or a file write fails, nothing is written (files that already existed keep their old contents) and the steps done so far come back with the error.

```json
{
  "path": "/abs/icon.design.json",
  "ops": [
    { "op": "create_document", "template": "Game icon 512" },
    { "op": "add_nodes", "nodes": [
      { "type": "rect", "name": "bg", "width": 512, "height": 512, "cornerRadius": 112, "fill": "#6c5ce7" },
      { "type": "path", "name": "star", "d": "M140 0 L173 100 L280 100 L193 160 L226 266 L140 200 L54 266 L87 160 L0 100 L107 100 Z", "fill": "#ffd34d", "x": { "center": "parent" }, "y": 60 },
      { "type": "text", "content": "GO", "fontSize": 96, "fill": "#ffffff", "x": { "center": "parent" }, "y": { "below": "star", "gap": 16 } }
    ] },
    { "op": "export_png", "outPath": "/abs/icon.png", "preview": 128 }
  ]
}
```

Tools (29):

- `create_design`: create a document, add nodes, and export in one call
- `create_document`: new document with a first frame or template
- `open_document`: load a document
- `get_editor_selection`: read the frame and selected IDs shared by editor windows for a document
- `list_frames`: list frames
- `list_nodes`: list nodes, optionally in one frame
- `get_node`: one node by id
- `add_nodes`: add nodes, with placements such as `x: {center: "parent"}`
- `update_nodes`: patch nodes by id
- `delete_nodes`: delete nodes
- `group_nodes`: group sibling nodes
- `ungroup_node`: replace a group with its children
- `duplicate_nodes`: copy nodes with an offset
- `boolean_op`: union, subtract, intersect, or exclude
- `reorder_nodes`: change z-order
- `align_nodes`: align by drawn box
- `distribute_nodes`: space nodes evenly
- `vectorize_image`: trace an image node into paths
- `add_frame`: add a frame
- `update_frame`: patch a frame
- `export_png`: export PNG (`preview` returns an image)
- `export_svg`: export SVG
- `export_all`: export frames in several formats and sizes
- `export_review`: one frame at small sizes plus grayscale
- `contact_sheet`: many frames as tiles in one image
- `set_style`: set color, outline, and glow tokens
- `get_style`: tokens and the nodes that use them
- `check_set`: check an icon set for consistency
- `help`: recipes by topic

For recipes, call the `help` tool with one of these topics: `coordinates`, `gradients`, `effects`, `shine`, `clip`, `outline`, `responses`, `export`, `text`, `compositing`, `layout`, `comic`, `components`, `style`.

## Document format

Each `.design.json` file holds one document. The JSON is close to SVG. `create`, `create_document`, and `create_design` add the extension when it is missing (`icon`, `icon.json`, `icon.design` → `icon.design.json`), return the path they wrote, and never replace an existing file you did not name exactly. The current `version` is `1`; files from v0.1 still open.

- Top level: `version`, `name`, `revision`.
- Structure: `pages[]` → `frames[]` (artboards) → `children[]` (nodes).
- Frame fields: `id`, `name`, `x`, `y`, `width`, `height`, `fill` (`null` means transparent).
- Node types: `rect`, `ellipse`, `line`, `path`, `text`, `image`, `group`.
- Fields shared by all nodes: `id` `name` `x` `y` `width` `height` `rotation` `scaleX` `scaleY` `opacity` `visible` `locked` `effects` `strokeAlign` `strokeLineJoin` `strokeLineCap` `pivotX` `pivotY` `seam` `role` `blendMode`.
- Paint (`fill` and `stroke`) is one of:
  - a hex color: `#RGB`, `#RRGGBB`, or `#RRGGBBAA`
  - `null` (no paint)
  - a linear gradient: `{ "type": "linear", "angle": 90, "stops": [...] }`. An angle of 0 runs left to right; 90 runs top to bottom.
  - a radial gradient: `{ "type": "radial", "cx", "cy", "r", "stops": [...] }`
- For a hard-edged highlight, put two stops at the same `offset`, for example white at `0.4` and then transparent at `0.4`.
- `image.src` is a data URL or a **local path inside the document folder**. `file:` URLs are rejected. External images are blocked by default. Use **Properties → External images** to preview an individual HTTPS image (requires CORS, up to 10 MiB). Previews are temporary and never embedded on save. Export requires a local file or data URL.

Coordinates:

- A node's `x` and `y` are measured from the top-left corner of its parent (a frame or a group). Both default to **0**.
- `path.d` and a line's `x1`, `y1`, `x2`, `y2` are in the node's own coordinates.
- New nodes have `stroke: null` unless you set a stroke.
- Default values live in `src/constants.ts`.

### Text

- Fields: `content` (`\n` starts a new line), `fontFamily`, `fontSize`, `fontWeight`, `textAlign` (`left`, `center`, or `right`), `letterSpacing` (in px), and `lineHeight` (a multiple of `fontSize`, default `1.2`).
- `textAutoResize` is `"auto-width"` (the default when omitted) or `"fixed-width"`. With `"fixed-width"`, `width` is the wrap width: lines break at spaces and between Japanese (CJK) characters, a single word wider than the line breaks between letters, and `height` is the number of lines × `lineHeight` × `fontSize`. Without a `width`, add_nodes and update_nodes keep the width the text has. The wrapped lines are saved in `metrics.lines`, so the editor, SVG, and PNG draw the same lines. Older files without the field keep their auto width. In the editor, dragging the left or right side of a text makes it fixed width; the corners scale the font (and a fixed width). The properties panel switches between Auto width and Fixed width.
- `textPath` puts the glyphs along a path in the node's own coordinates, for example `{ "d": "M0 100 Q200 0 400 100", "startOffset": 0.5 }`.
- With auto width, `width`, `height`, and `metrics` are measured with resvg (the same renderer that export uses) every time the document is saved or exported. They describe the box around the glyphs themselves, without the stroke. Selection, the rotation pivot, effect regions, `ids` export, and layout warnings therefore follow the actual letters. Older files without `metrics` are measured when you export them.
- The stroke is drawn behind the fill (`paint-order="stroke"`), so a thick game-style outline never covers the letters.
  - `strokeAlign: "center"` shows half of `strokeWidth` outside the glyph.
  - `"outside"` shows the full `strokeWidth` outside the glyph.
  - `"inside"` keeps the stroke within the glyph.
- For a second or third outline, add an effect such as `{ "type": "outerStroke", "width": 23, "color": "#B8FFF4" }`. The width is measured from the glyph edge. One text node now does what used to take three stacked copies of the same text.
- Fonts: the default `fontFamily` is `Inter, sans-serif`. Inter 4.1 (Regular, Bold, ExtraBold; SIL OFL 1.1) ships in `fonts/` and is always loaded for export and measurement, and generic `sans-serif` also maps to it, so weights such as 800 render bold on macOS, Linux, and Windows alike. Other weights use the nearest face (600 → Bold). You can also use installed fonts and `.ttf`, `.otf`, or `.ttc` files in the document folder, its `fonts/` folder, or an asset root. Set `fontFamily` to the font's family name (as Font Book shows it). Characters a font lacks are drawn in the next family of a comma-separated list, then in a fallback (Inter, Hiragino Sans, and so on); export measures where each piece goes, and the editor and SVG export use the same pieces. When no font has the family name, the text is drawn in Inter and export returns a `font_missing` warning (also listed in the editor). Variable fonts draw only their default weight (`font_variable` warning); use static `.ttf`/`.otf` files for other weights. System fonts are read only when some text needs a family or character that Inter lacks (for example Japanese or emoji). The editor loads the same Inter files and the document's own `.ttf`/`.otf` fonts; browsers cannot load `.ttc` collections, so those show in the editor only when installed.

### Compositing

- Soft mask: a group with `"mask": "alpha"` (or `"luminance"`) uses its first child as the mask and does not draw that child. Give the child a gradient to fade the other children out smoothly. `clip` is still the hard-edged cut.
- Color grading: add `"adjust": { "brightness", "contrast", "saturation", "hue", "tint": { "color", "amount" } }` to a node, a group, or a frame (with `update_frame`).
  - Values range from -1 to 1. `hue` is in degrees, and the tint `amount` ranges from 0 to 1.
  - The adjustment applies after the node's effects.
  - On a frame, it also grades the background.
- Vignette: a frame's `"vignette": { "amount": 0.5, "size": 0.5, "color": "#000000" }` darkens the corners on top of everything else.
- Images: `"fit"` is `"fill"` (stretch, the default), `"cover"` (fill the box and crop), or `"contain"` (fit inside the box, leaving empty bands). `cornerRadius` rounds the corners.

In the editor, the properties panel has controls for masks, image fit and corner radius, and node adjustments. Frame `adjust` and `vignette` are available from MCP and the CLI only (`update-frame --adjust '{...}' --vignette '{...}'`). They are one-off finishing settings that an agent sets with exact numbers.

### Comic shapes, fills, and components

- Shapes: a path node can take `"shape"` instead of `"d"`. The shapes are:
  - `rays`: light rays
  - `speedLines`: lines that converge on the center to focus attention
  - `burst`: a star-shaped explosion
  - `sparkle`: a four-point twinkle
  - `bubble`: a speech bubble with a tail that points to `tailX`, `tailY`

  `d` is rebuilt from the shape and the node's size, so resizing the node redraws the shape. If you write `d` by hand, `shape` is removed. Rays and speed lines extend past the corners of the box, so put them in a clip group.
- Fills: `{ "type": "pattern", "kind": "dots" | "lines" | "grid", "color", "background", "size", "weight", "angle" }` makes a screen tone, and `{ "type": "noise", "color", "amount", "scale" }` adds grain. Both work for `fill` and `stroke`, and the editor's paint field offers them.
- Brush strokes: `"widthProfile": [0.2, 1, 0.3]` on a path scales `strokeWidth` along the path from start to end.
- Components: a group with `"component": true` is a master.
  - A group with `"instanceOf": "<master id>"` is an instance. It copies the master's children on every edit, so one change to the master updates every instance.
  - `"overrides": { "hat": { "fill": "#ff0000" } }` changes one of the master's descendants, found by id or name, for that instance only.
  - The children of an instance are locked. The editor shows which master an instance follows, and you can detach the instance there.

In the editor, the properties panel has pattern and noise fills, the component checkbox, and instance detach. Shapes, `widthProfile`, and overrides are available from MCP and the CLI only. Their parameters are numbers that an agent sets precisely, and the editor already shows and moves the resulting nodes. Resizing a shape in the editor redraws it.

### Style tokens and set check

An icon set usually shares a palette, an outline width, and a glow. Instead of repeating hex values, store them in the document as tokens:

```json
"style": {
  "colors": { "ink": "#1b1b2f", "brand": "#ff3366" },
  "outlines": { "line": { "width": 12, "color": "ink" } },
  "glows": { "soft": { "color": "#ffd34d", "blur": 16 } }
}
```

- Token names use lowercase `a-z`, `0-9`, `_`, and `-`, up to 32 characters. An outline or glow color is either a hex value or the name of a color token.
- A node binds to tokens with `"use": { "fill": "brand", "stroke": "ink", "outline": "line", "glow": "soft" }`.
  - `outline` sets a group's `outline.stroke` and `outline.strokeWidth`. On other nodes, it sets `stroke` and `strokeWidth`.
  - `glow` replaces the node's first `outerGlow` effect, or adds one if there is none.
- Token values are written into the nodes on every edit and before every export. Changing one token therefore updates every frame, the editor, and the PNG and SVG output. Instances of a bound component update too.
- To unbind:
  - Setting a bound property such as `fill` directly, without `use`, unbinds it and keeps the value you set.
  - `"use": { "fill": null }` unbinds `fill` and keeps its current color.
  - `"use": null` unbinds everything.
- Deleting a token that is still in use fails, and the error lists the node ids that use it.
- `check_set` (CLI `check-set`) treats every frame of every document you give it as one icon, and reports the outliers:
  - `off_palette`: colors that are not in the palette. The palette is the documents' color tokens plus any `--palette` colors. Without a palette, this check is skipped and the most-used colors are listed instead.
  - `outline_width`: outline widths far from the set's median. It uses group outline widths, or stroke widths in frames without group outlines, scaled to a 512 px frame.
  - `silhouette_size`: the size of the content relative to its frame, far from the set's median.

```bash
npx tsx src/cli/index.ts style set ./icons.design.json --color ink=#1b1b2f --color brand=#ff3366 --outline line=12:ink --glow soft=#ffd34d:16
npx tsx src/cli/index.ts update-node ./icons.design.json <id> --use '{"fill":"brand","outline":"line"}'
npx tsx src/cli/index.ts style show ./icons.design.json
npx tsx src/cli/index.ts check-set ./icons.design.json ./more.design.json --palette '#ffffff' [--json]
```

From MCP, use `set_style`, `get_style`, `check_set`, and the `use` field on `add_nodes` and `update_nodes` (help topic `style`).

In the editor, the Style section of the properties panel lists the color tokens and how many nodes use each one. You can edit a token's color and see the change live (it can be undone), add tokens, and bind the selection's fill, stroke, outline, or glow to a token.

## File locations

- To use images outside the document folder, pass `--asset-root` (CLI) or `assetRoots` (MCP), or set `LOCAL_DESIGN_ASSET_ROOTS`.
- The editor opens only these files: files in the `--file` directory or the `--workspace` directory, files you chose with the system dialog while this server has been running, and existing `.design.json` files on the recent list. The browser cannot send the server a path to a new location.

## Export PNG / SVG

```bash
npx tsx src/cli/index.ts export-png ./icon.design.json --out ./icon.png --size 2x --transparent
npx tsx src/cli/index.ts export-png ./icon.design.json --out ./icon.png --size 64w
npx tsx src/cli/index.ts export-png ./icon.design.json --out ./icon.png --preset "Roblox 512"
npx tsx src/cli/index.ts export-svg ./icon.design.json --out ./icon.svg --transparent
npx tsx src/cli/index.ts export-all ./icon.design.json --out-dir ./out --formats png,svg --sizes 1x,2x --pattern '{name}@{size}.{ext}'
```

Sizes:

- Size specs work like Figma's and are case-insensitive: `2x`, `0.5x`, `64w`, `128h`. Spaces are allowed.
- PNG export scales both axes by the same factor. For example, `64w` on a frame 100 px wide means a scale of `0.64`; the image is not stretched.
- The side you specify is exact in PNG pixels. The other side is rounded to a whole number, with a minimum of 1.
- Scale is limited to 0.01–16, and pixel sizes to 1–8192.
- SVG ignores the size and writes one file per frame.
- Presets (`--preset`, MCP `preset`, and buttons in the Export window): `Roblox 512` is `512w`, `App Store 1024` is `1024w`, and `1x, 2x` (export-all only). An explicit `--size` or `--sizes` takes priority over the preset.

File names:

- The default pattern is `{name}@{size}.{ext}`. The available placeholders are `{name}`, `{id}`, `{size}`, `{scale}` (the numeric scale), `{ext}`, and `{index}`.
- The pattern must be a relative path without `..`, so output always stays inside `--out-dir`.
- If two outputs would get the same name, export fails with an error.

Rendering:

- PNG files are rendered with resvg.
- A frame with `fill: null` exports with a transparent background by default.

Selection export (`--ids`, MCP `ids`, or the current selection in the editor) crops the PNG and SVG to the visual bounds of the selection. The bounds include group transforms, rotation, stroke, and effects. Size specs apply to that box instead of the frame, and the frame's fill is left out. Exporting a whole frame works as before.

Exporting from the editor:

- The Export window shows a live PNG preview and the pixel size. The properties panel also has an Export section (target, size, format) that uses the same save dialog.
- You cannot type an output path. A single export uses the system Save dialog, and a batch export uses a folder dialog. The Export button stays disabled until you choose a location.
- If no system dialog is available, the editor tells you so. The CLI and MCP still work.
- The HTTP API writes only to locations chosen through that dialog in the same server process, which it refers to by an opaque handle. It does not accept an output path from the browser.

Game-style icons (a thick outline, a radial fill, and a glow) work well at 512×512 with `fill: null`, `group_nodes` with `outline` and `outerGlow`, and a clipped highlight with `role: "decor"`. See `docs/samples/` for examples.

### Review, align, and warnings

- `export_review` (CLI `review <file> --out sheet.png [--frame id] [--sizes 640w,320w,160w] [--no-gray]`) renders one frame at several small sizes side by side, plus a grayscale copy, in one PNG. The MCP tool returns it as an image together with the warnings. Thumbnails are viewed small, so check that the title still reads at 160w and that the gray copy still has enough contrast.
- `add_nodes` and `update_nodes` take placements for `x` and `y`, resolved against drawn boxes after text is measured: `x: {"center": "parent"}`, `{"left"|"right": "<sibling name>"}`, `y: {"middle"|"top"|"bottom": ...}`, or `y: {"below"|"above": "<sibling name>", "gap": 16}`. Names from the same call work. The response lists each node's `type`, `x`, `y`, `width`, and `height`. `update_nodes` also accepts flat keys (`{id, x, fill}`) without `patch`.
- `align_nodes` and `distribute_nodes` (CLI `align` and `distribute`) move sibling nodes by the box they are drawn in (for text, the glyphs). A single node aligns to its parent (a frame or a group); several nodes align to the box around all of them.
  - Editor shortcuts: Option/Alt + A, H, D, W, V, or S aligns left, center, right, top, middle, or bottom. Option/Alt + Shift + H or V distributes horizontally or vertically.
  - With several nodes selected, the context menu has the same commands.
- Export warnings:
  - `near_edge` and `off_center`: the content is too close to the edge or off center. A background that covers the frame (or 92% of both sides) does not count as content. `off_center` with an `id` means that one node's center is 2 px to 8% away from the frame center, which usually means it was meant to be centered.
  - `text_overflow`: text crosses the frame edge. The warning says by how many px on each side.
  - `low_contrast`: the contrast between text and whatever is drawn behind it is below a WCAG ratio of 3:1. Text passes if any edge in the chain fill → stroke → outer rings → background reaches 3:1, so a dark outline around light letters counts.
- `contact_sheet` (CLI `contact-sheet <file...> --out sheet.png [--frames a,b] [--size 160w] [--columns N] [--gray]`) puts up to 48 frames from one or more documents into one labeled grid PNG, with the warnings for each frame. Use it to compare an icon set or thumbnail variations at a glance. If a frame cannot be rendered, its tile stays in the grid and gets an `error` field.
- MCP `export_png` returns only its JSON result. Pass `preview` (a width in px, up to 256) to also get a preview image, for example `"preview": 128`. The file on disk still follows `size` or `preset`.
- The editor uses Japanese when the preferred desktop or browser language is Japanese, and English otherwise. In the browser, use `?lang=ja` or `?lang=en` to override it.
- The properties panel shows warnings separately from optional layout suggestions (edge spacing and centering). Expand the suggestion count to see the list. Export opens both lists by default. Click a warning to select its node. The list refreshes after each autosave. The Export window also shows the frame at 320w, at 160w, and at 160w in grayscale.

## Vectorize images

Vectorizing traces a bitmap `image` node into a group of filled `path` layers with the same position, size, and rotation.

```bash
npx tsx src/cli/index.ts vectorize ./icon.design.json --node <image-id> --colors 8 --detail 4
```

Options (`--colors 8` and `--colors=8` both work):

- `--colors`: 2–32, default 8.
- `--detail`: 0.2–20, default 4.
- `--smooth`: 0–8, default 2. 0 means straight polygon edges.

Lower values give fewer paths and smaller path data.

From MCP, call `vectorize_image` with `path`, `id`, and the optional `colors`, `detail`, and `smooth`, which have the same ranges and defaults. In the editor, select an image, drag the sliders to preview the trace live, and then click **Apply** to write the paths.

How it works:

- Tracing uses [VTracer](https://github.com/visioncortex/vtracer) (`@visioncortex/vtracer`, MIT OR Apache-2.0) from Node.
- Colors maps to VTracer's `maxColors`. Detail controls speckle filtering and curve simplification. Smooth chooses between polygons and splines. Remove bg drops the solid fill in the corners.
- Pixels with less than 50% alpha, such as a soft outer glow, are treated as empty, so they do not turn into a solid halo.
- Photographs and smooth gradients still break into visible color bands.
- If the result would be too large (too many paths), vectorizing fails instead of writing a huge document. Try fewer colors or a lower detail.

## Local server security

The editor's HTTP API accepts connections from this computer only. Do not expose it on a LAN or the public internet.

- The Host header must be `127.0.0.1`, `localhost`, or `[::1]` with the server's port. Any other host gets 403.
- A request with an `Origin` from another site gets 403.
- Each server process generates a random token and puts it in the page. Every `/api` call must include it, or it gets 401.
- Write requests must have `Content-Type: application/json`.
- `GET /api/document` never creates a file; it returns 404 if the file is missing. New files are created only after you confirm the system Save dialog.
- Only `*.design.json` paths are accepted as documents. Allowed locations are the `--file` directory or `--workspace`, files chosen with the dialog in this process, and existing files on the recent list.
- Image and export paths cannot follow symlinks out of the allowed folders. See [SECURITY.md](SECURITY.md).

## License

MIT. Copyright (c) 2026 yasu-make. See [LICENSE](LICENSE) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) (OFL-1.1 for Inter, MPL-2.0 for `@resvg/resvg-js`, MIT OR Apache-2.0 for `@visioncortex/vtracer`).

## Tests

```bash
npm ci
npx playwright install chromium   # once, for the e2e tests
npm test
```

The tests need Node.js 22.12 or later (Vitest requires it). `npm test` runs `npm run test:unit` (Vitest) and then `npm run test:e2e` (Playwright). The e2e tests start the editor on port 4173; set `LOCAL_DESIGN_PORT` to use another port.

To regenerate the sample PNG and SVG files, run `npx tsx scripts/render-samples.ts`.
