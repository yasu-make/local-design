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

Then open `http://127.0.0.1:4173/?file=/absolute/path/example.design.json`. Without `?file=`, the start screen asks for a path. New files are created with PUT if they do not exist, inside the server workspace.

## CLI

```bash
npx tsx src/cli/index.ts create ./icon.design.json --name Gem --width 512 --height 512 --fill none
npx tsx src/cli/index.ts add-frame ./icon.design.json --name 'Frame 2' --width 512 --height 512 --fill none
npx tsx src/cli/index.ts add-node ./icon.design.json --type rect --x 40 --y 40 --width 120 --height 80 --fill '#4A90D9'
npx tsx src/cli/index.ts add-node ./icon.design.json --type path --json '{"type":"path","d":"M 0 0 L 40 40","stroke":"#222222","strokeWidth":8,"strokeAlign":"outside"}'
npx tsx src/cli/index.ts duplicate ./icon.design.json <id> --dx 24 --dy 24
npx tsx src/cli/index.ts boolean ./icon.design.json union <id> <id> --radius 8
npx tsx src/cli/index.ts reorder ./icon.design.json <id> --to front
npx tsx src/cli/index.ts export-all ./icon.design.json --out-dir ./out --formats png,svg --scales 1,2 --transparent --asset-root ./assets
npx tsx src/cli/index.ts open ./icon.design.json
```

`create --no-frame` makes an empty page; add a frame with `add-frame`. After `npm run build`, replace `npx tsx src/cli/index.ts` with `node dist/cli/index.js`.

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

Editing tools return `{ "ids": [{ "id", "parent" }], "warnings" }` by default. Pass `return: "full"` for node bodies. Use the `help` tool (`topic`: `coordinates`, `gradients`, `effects`, `shine`, `clip`, `outline`, `responses`, `export`) for recipes.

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

Origin is the parent (frame or group) top-left. Node `x`,`y` default to **0,0**. `path.d` and line `x1,y1,x2,y2` are node-local. New nodes have `stroke: null` unless you set it. Defaults live in `src/constants.ts`.

## Migration

- Images outside the document folder need `--asset-root` (CLI), `assetRoots` (MCP), or `LOCAL_DESIGN_ASSET_ROOTS`.
- The editor only opens and saves files inside the `--file` directory or `--workspace`.

## Export PNG / SVG

```bash
npx tsx src/cli/index.ts export-png ./icon.design.json --out ./icon.png --scale 2 --transparent
npx tsx src/cli/index.ts export-svg ./icon.design.json --out ./icon.svg --transparent
npx tsx src/cli/index.ts export-all ./icon.design.json --out-dir ./out --formats png,svg --scales 1,2 --pattern '{name}@{scale}x.{ext}'
```

PNG is rasterized with resvg. Frame `fill: null` exports transparent by default. The `{name}` `{id}` `{scale}` `{ext}` `{index}` pattern must be a relative path without `..`; output stays inside `--out-dir`.

Game-style icons (thick outline, radial fill, glow) work well at 512×512 with `fill: null`, `group_nodes` + `outline` + `outerGlow`, and a clipped highlight with `role: "decor"`. Examples: `docs/samples/`.

## Local server security

The editor HTTP API is loopback-only. It is not safe to expose on a LAN or the public internet.

- Host must be `127.0.0.1` / `localhost` / `[::1]` with the server port; anything else is 403.
- A cross-origin `Origin` is 403.
- A per-process random token is injected into the page and required on every `/api` call (401 without it).
- Writes need `Content-Type: application/json`.
- `GET /api/document` never creates files (404 if missing).
- Only `*.design.json` document paths, confined to the `--file` directory or `--workspace`.
- Image and export paths cannot follow symlinks out of the jail. See [SECURITY.md](SECURITY.md).

## License

MIT. Copyright (c) 2026 yasu-make. See [LICENSE](LICENSE) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) (OFL-1.1 for Inter, MPL-2.0 for `@resvg/resvg-js`).

## Tests

```bash
npm ci
npm test
```

Regenerate sample PNG/SVG with `npx tsx scripts/render-samples.ts`.
