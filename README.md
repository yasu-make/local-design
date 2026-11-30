# local-design

A local Figma-like vector design tool. The browser editor, CLI, and MCP server read and write the same `*.design.json` documents and export PNG / SVG. There is no cloud, account, or telemetry.

Requires Node.js 20+ (LTS). The editor UI is English.

## Install from source

This package is not published to npm (`private: true`). Use it from a clone:

```bash
git clone https://github.com/yasu-make/local-design.git
cd local-design
npm ci
npm run build
```

The CLI entry is `dist/cli/index.js` after a build:

```bash
node dist/cli/index.js --help
npx tsx src/cli/index.ts --help   # from a source checkout
```

Start the editor:

```bash
npm run dev
# or, after build:
node dist/cli/index.js open ./example.design.json
```

Then open `http://127.0.0.1:4173/?file=/absolute/path/example.design.json`. Without `?file=`, the start screen can create a file (New) or open one through the system file dialog. The header shows the file name; the full path is on the title tooltip. Recent files (last 8) are listed from the file name menu and stored in the OS user config directory (`~/.config/local-design/recent.json`, or the platform equivalent). The URL `?file=` updates when you switch files so a reload reopens the same document.

Frames: the dropdown at the top of the layer panel shows the current frame and its position (2/5). Click it or press ↑/↓ to list every frame with its size; Enter selects, Escape closes, and the trash icon deletes a frame. Double-click the dropdown to rename the current frame. The + next to the Frames heading adds a frame.

## Windows で起動する

1. [Node.js](https://nodejs.org) 20 以上（LTS）をインストールする。
2. リポジトリを取得する（`git clone`、または ZIP をダウンロードして展開）。
3. `start-windows.cmd` をダブルクリックする。初回は `npm ci` とビルドで数分かかる。
4. 起動するとブラウザでエディタが開く。

- 保存先の既定は `%USERPROFILE%\Documents\local-design`（環境変数 `LOCAL_DESIGN_WORKSPACE` で変更できる）。
- 終了するにはコンソールウィンドウを閉じる。
- サーバーは `127.0.0.1` だけで待ち受ける。他の PC からは接続できない。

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

`create --template "Game icon 512"` (512×512 transparent) or `--template "App Store 1024"` (1024×1024 white) starts from an icon template; `Blank` is the 800×600 default, and `--width`/`--height`/`--fill` override the template. MCP `create_document` takes `template` too, and the editor's New asks for one. Icon-sized frames show a dashed safe-area guide 4% in from each edge (the same inset as the `near_edge` warning); toggle it with Safe area in the toolbar. `create --no-frame` makes an empty page; add a frame with `add-frame`. After `npm run build`, replace `npx tsx src/cli/index.ts` with `node dist/cli/index.js`.

## MCP setup

stdio server. Replace `REPO` with the absolute clone path. After `npm run build` you can run `node dist/mcp/index.js` instead of `tsx`.

Claude Code (`~/.claude.json` or the project `.mcp.json`):

```json
{
  "mcpServers": {
    "local-design": {
      "command": "npx",
      "args": ["tsx", "src/mcp/index.ts"],
      "cwd": "REPO",
      "env": {
        "LOCAL_DESIGN_ASSET_ROOTS": "/absolute/path/to/assets"
      }
    }
  }
}
```

Cursor (`~/.cursor/mcp.json`):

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

Built install:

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

Editing tools return `{ "ids": [{ "id", "parent" }], "warnings" }` by default. Pass `return: "full"` for node bodies. Use the `help` tool (`topic`: `coordinates`, `gradients`, `effects`, `shine`, `clip`, `outline`, `responses`, `export`, `text`, `compositing`, `layout`, `comic`, `components`, `style`) for recipes.

## Document format

One file is one document. Extension: `.design.json`. JSON close to SVG. `version` is `1`. v0.1 files still open.

- `version` / `name` / `revision`
- `pages[]` → `frames[]` (artboards) → `children[]` (nodes)
- Frame: `id` `name` `x` `y` `width` `height` `fill` (`null` = transparent)
- Node types: `rect` `ellipse` `line` `path` `text` `image` `group`
- Shared: `id` `name` `x` `y` `width` `height` `rotation` `scaleX` `scaleY` `opacity` `visible` `locked` `effects` `strokeAlign` `strokeLineJoin` `strokeLineCap` `pivotX` `pivotY` `seam` `role` `blendMode`
- Paint (`fill` / `stroke`): `#RGB` / `#RRGGBB` / `#RRGGBBAA`, `null`, linear `{ "type": "linear", "angle": 90, "stops": [...] }` (0 = left→right, 90 = top→bottom), or radial `{ "type": "radial", "cx", "cy", "r", "stops": [...] }`
- Hard highlight: two stops at the same `offset` (for example `0.4` white then `0.4` transparent)
- `image.src`: data URL or a **local path inside the document folder**. `file:` is rejected. Remote `http(s)` may show in the editor; export does not fetch it.

### Text

- `content` (`\n` starts a new line), `fontFamily`, `fontSize`, `fontWeight`, `textAlign` (`left` / `center` / `right`), `letterSpacing` (px), `lineHeight` (multiple of `fontSize`, default `1.2`), `textPath` (`{ "d": "M0 100 Q200 0 400 100", "startOffset": 0.5 }` puts the glyphs on a node-local path).
- `width` / `height` / `metrics` are measured with resvg (the renderer export uses) whenever the document is saved or exported. They are the glyph ink box without stroke, so selection, the rotation pivot, effect regions, `ids` export, and layout warnings follow the real letters. Old files without `metrics` are measured on export.
- Stroke is drawn behind the fill (`paint-order="stroke"`), so a thick game-style outline never eats into the letters. `strokeAlign: "center"` shows `strokeWidth / 2` outside the glyph, `"outside"` shows the full `strokeWidth`, `"inside"` keeps it within the glyph.
- A second (or third) outline is an effect: `{ "type": "outerStroke", "width": 23, "color": "#B8FFF4" }` (width from the glyph edge). One text node replaces the old "same text three times" stack.
- Fonts: system fonts plus `.ttf` / `.otf` / `.ttc` files in the document folder, its `fonts/` folder, and asset roots. Use the font's family name in `fontFamily`. The editor canvas uses the browser's fonts.

### Compositing

- Soft mask: a group with `"mask": "alpha"` (or `"luminance"`) uses its first child as the mask and does not paint it. A gradient on that child fades the other children out smoothly; `clip` stays the hard cut.
- Color grading: `"adjust": { "brightness", "contrast", "saturation", "hue", "tint": { "color", "amount" } }` on a node, a group, or a frame (`update_frame`). Ranges are -1..1 (hue in degrees, tint amount 0..1). It applies after the node's effects. A frame `adjust` also grades the background.
- Frame `"vignette": { "amount": 0.5, "size": 0.5, "color": "#000000" }` darkens the corners on top of everything.
- Images: `"fit": "fill"` (stretch, default) / `"cover"` (fill the box and crop) / `"contain"` (letterbox), `cornerRadius`.

Editor: mask, image fit / corner radius, and node adjust are in the properties panel. Frame `adjust` / `vignette` are MCP / CLI only (`update-frame --adjust '{...}' --vignette '{...}'`) because they are one-off finishing settings an agent sets with exact numbers.

### Comic shapes, fills, and components

- Path nodes take `"shape"` instead of `"d"`: `rays` (light rays), `speedLines` (集中線), `burst` (star explosion), `sparkle` (four-point twinkle), `bubble` (speech bubble with a tail to `tailX`, `tailY`). `d` is rebuilt from the shape and the node size, so resizing redraws it; writing `d` by hand drops `shape`. Rays and speed lines run past the box corners: put them in a clip group.
- Fills: `{ "type": "pattern", "kind": "dots" | "lines" | "grid", "color", "background", "size", "weight", "angle" }` (screen tone) and `{ "type": "noise", "color", "amount", "scale" }` (grain). Both work for `fill` and `stroke`, and the editor's paint field offers them.
- `"widthProfile": [0.2, 1, 0.3]` on a path multiplies `strokeWidth` from start to end, for brush-like outlines.
- Components: a group with `"component": true` is a master. A group with `"instanceOf": "<master id>"` copies the master's children on every edit, so one change to the master updates every instance. `"overrides": { "hat": { "fill": "#ff0000" } }` patches a master descendant by id or name for that instance. Instance children are locked; the editor shows which master an instance follows and can detach it.

Editor: pattern / noise fills, the component checkbox, and instance detach are in the properties panel. Shapes, `widthProfile`, and overrides are MCP / CLI only. Their parameters are numeric recipes an agent sets precisely, and the editor already shows and moves the resulting nodes. Resizing a shape in the editor redraws it.

### Style tokens and set check

An icon set shares a palette, an outline width, and a glow. Put them in the document as tokens instead of repeating hex values:

```json
"style": {
  "colors": { "ink": "#1b1b2f", "brand": "#ff3366" },
  "outlines": { "line": { "width": 12, "color": "ink" } },
  "glows": { "soft": { "color": "#ffd34d", "blur": 16 } }
}
```

- Names are lowercase `a-z0-9_-` (up to 32 characters). Outline and glow colors are a hex or a color token name.
- A node binds with `"use": { "fill": "brand", "stroke": "ink", "outline": "line", "glow": "soft" }`. `outline` sets a group's `outline.stroke` and `outline.strokeWidth` (other nodes: `stroke` and `strokeWidth`). `glow` replaces the first `outerGlow` effect, or appends one.
- The values are written into the nodes on every edit and before export, so changing one token updates every frame, the editor, and PNG/SVG output. Instances of a bound component follow too.
- Setting a bound property (for example `fill`) without `use` unbinds it and keeps your value. `"use": { "fill": null }` unbinds and keeps the color; `"use": null` unbinds everything. Deleting a token that is still used is an error that lists the node ids.
- `check_set` / `check-set` treats every frame of every given document as one icon and lists outliers: `off_palette` colors (palette = the documents' color tokens plus `--palette`), `outline_width` far from the set median (group outline widths, or stroke widths in frames without group outlines, scaled to a 512 px frame), and `silhouette_size` (content box against the frame) far from the median. With no palette it skips the color check and lists the most used colors instead.

```bash
npx tsx src/cli/index.ts style set ./icons.design.json --color ink=#1b1b2f --color brand=#ff3366 --outline line=12:ink --glow soft=#ffd34d:16
npx tsx src/cli/index.ts update-node ./icons.design.json <id> --use '{"fill":"brand","outline":"line"}'
npx tsx src/cli/index.ts style show ./icons.design.json
npx tsx src/cli/index.ts check-set ./icons.design.json ./more.design.json --palette '#ffffff' [--json]
```

MCP: `set_style`, `get_style`, `check_set`, and `use` on `add_nodes` / `update_nodes` (help topic `style`). The editor's Style section lists color tokens with how many nodes use each, edits a token color live (undoable), adds tokens, and binds the selection's fill, stroke, outline, or glow.

Origin is the parent (frame or group) top-left. Node `x`,`y` default to **0,0**. `path.d` and line `x1,y1,x2,y2` are node-local. New nodes have `stroke: null` unless you set it. Defaults live in `src/constants.ts`.

## Migration

- Images outside the document folder need `--asset-root` (CLI), `assetRoots` (MCP), or `LOCAL_DESIGN_ASSET_ROOTS`.
- The editor opens files in the `--file` directory or `--workspace`, files chosen through the system dialog in this server session, and existing `.design.json` files on the recent list. It does not accept a client-supplied path for a new location.

## Export PNG / SVG

Size specs are Figma-style and case-insensitive: `2x`, `0.5x`, `64w`, `128h` (whitespace allowed). PNG uses one uniform scale on both axes (`64w` on a 100-wide frame is scale `0.64`, not a stretch). The specified side is exact PNG pixels; the other side is rounded to an integer (minimum 1). Scale is limited to 0.01–16; pixel sizes to 1–8192. SVG ignores size (one file per frame). Default pattern: `{name}@{size}.{ext}` (`{scale}` is still the numeric scale). Duplicate output names error. Presets (`--preset`, MCP `preset`, and buttons in the export dialog): `Roblox 512` = `512w`, `App Store 1024` = `1024w`, `1x, 2x` (export-all only). An explicit `--size`/`--sizes` wins over the preset.

```bash
npx tsx src/cli/index.ts export-png ./icon.design.json --out ./icon.png --size 2x --transparent
npx tsx src/cli/index.ts export-png ./icon.design.json --out ./icon.png --size 64w
npx tsx src/cli/index.ts export-png ./icon.design.json --out ./icon.png --preset "Roblox 512"
npx tsx src/cli/index.ts export-svg ./icon.design.json --out ./icon.svg --transparent
npx tsx src/cli/index.ts export-all ./icon.design.json --out-dir ./out --formats png,svg --sizes 1x,2x --pattern '{name}@{size}.{ext}'
```

### Review, align, and warnings

- `export_review` (CLI `review <file> --out sheet.png [--frame id] [--sizes 640w,320w,160w] [--no-gray]`) renders one frame at small sizes side by side plus a grayscale copy in one PNG. The MCP tool returns it as an image together with the warnings. Thumbnails are seen small; check the title at 160w and the value contrast in the gray copy.
- `align_nodes` / `distribute_nodes` (CLI `align`, `distribute`) move siblings by their drawn box (glyphs for text). One node aligns to its parent (frame or group); several align to their union. In the editor: Option/Alt + A, H, D, W, V, S (left, center, right, top, middle, bottom) and Option/Alt + Shift + H / V to distribute; multi-selections also have these in the context menu.
- Export warnings add `text_overflow` (text crosses the frame edge, with how many px per side) and `low_contrast` (text vs what is painted behind it, WCAG ratio below 3). A text passes when any boundary from fill → stroke → outer rings → background reaches 3:1, so a dark outline around light letters counts.
- `contact_sheet` (CLI `contact-sheet <file...> --out sheet.png [--frames a,b] [--size 160w] [--columns N] [--gray]`) puts up to 48 frames from one or more documents in one grid PNG, labeled, with each frame's warnings. Use it to compare an icon set or thumbnail variants in one look. A frame that cannot be rendered keeps its tile and gets an `error` field.
- MCP `export_png` returns a 256px-wide preview image of the exported PNG after its JSON.
- The editor lists the current frame's warnings in the properties panel and the Export window as short fixes ("Too close to edge — move 12px right"). Click one to select the node. The list refreshes after autosave. The Export window also shows the frame at 320w, 160w, and 160w gray.

PNG is rasterized with resvg. Frame `fill: null` exports transparent by default. The `{name}` `{id}` `{size}` `{scale}` `{ext}` `{index}` pattern must be a relative path without `..`; output stays inside `--out-dir`.

Selection export (`--ids` / MCP `ids` / editor selection) crops PNG and SVG to the selection’s visual bounds in frame space, including group transforms, rotation, stroke, and effects. Size specs apply to that box, not the frame. Frame fill is omitted. Exporting the frame is unchanged.

The properties panel has an Export section (target, size, format) that uses the same native save dialog as the Export window.

In the editor, Export shows a live PNG preview and pixel size. There is no free-text output path. Single export uses the system Save dialog; batch export uses a folder dialog. Export stays disabled until a location is chosen. If a system dialog is not available, the editor says so and CLI/MCP still work. The HTTP API writes only to destinations chosen through that dialog in the same process (opaque handle). It does not accept a client-supplied output path.

Game-style icons (thick outline, radial fill, glow) work well at 512×512 with `fill: null`, `group_nodes` + `outline` + `outerGlow`, and a clipped highlight with `role: "decor"`. Examples: `docs/samples/`.

## Vectorize images

Trace a bitmap `image` node into a group of filled `path` layers (same position, size, and rotation). Options: `--colors` / `--colors=N` (2–32, default 8), `--detail` / `--detail=N` (0.2–20, default 4), and `--smooth` / `--smooth=N` (0–8, default 2). Lower values measurably reduce path count and path-data size.

Tracing uses [VTracer](https://github.com/visioncortex/vtracer) (`@visioncortex/vtracer`, MIT OR Apache-2.0) from Node. Colors maps to `maxColors`, Detail to speckle filtering and curve simplify, Smooth to polygon vs spline (0 = polygon), and Remove bg drops the solid corner fill. Sub-50% alpha (soft outer glow) is treated as empty so it does not become a solid halo. Photographs and smooth gradients still quantize into bands. In the editor, sliders live-preview the trace; Apply writes the paths.

```bash
npx tsx src/cli/index.ts vectorize ./icon.design.json --node <image-id> --colors 8 --detail 4
```

MCP: `vectorize_image` with `path`, `id`, optional `colors` (2–32, default 8), `detail` (0.2–20, default 4), and `smooth` (0–8, default 2). In the editor, select an image and drag the sliders for a live preview, then **Apply**. Results that are too large (too many paths) fail instead of writing a huge document — try fewer colors or lower detail.

## Local server security

The editor HTTP API is loopback-only. It is not safe to expose on a LAN or the public internet.

- Host must be `127.0.0.1` / `localhost` / `[::1]` with the server port; anything else is 403.
- A cross-origin `Origin` is 403.
- A per-process random token is injected into the page and required on every `/api` call (401 without it).
- Writes need `Content-Type: application/json`.
- `GET /api/document` never creates files (404 if missing). New files are created only after the system Save dialog.
- Only `*.design.json` document paths. Allowed locations: the `--file` directory or `--workspace`, this process's dialog allowlist, or an existing recent file.
- Image and export paths cannot follow symlinks out of the jail. See [SECURITY.md](SECURITY.md).

## License

MIT. Copyright (c) 2026 yasu-make. See [LICENSE](LICENSE) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) (OFL-1.1 for Inter, MPL-2.0 for `@resvg/resvg-js`, MIT OR Apache-2.0 for `@visioncortex/vtracer`).

## Tests

```bash
npm ci
npm test
```

Regenerate sample PNG/SVG with `npx tsx scripts/render-samples.ts`.
