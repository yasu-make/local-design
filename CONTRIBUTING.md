# Contributing

## Setup

Development needs Node.js 22.12 or later (Vitest requires it). The built app runs on 20.19 or later.

```bash
git clone https://github.com/yasu-make/local-design.git
cd local-design
npm ci
npx playwright install chromium
```

## Checks

```bash
npm run lint
npm run typecheck
npm run test:unit
npm run test:e2e
```

`npm test` runs unit tests then Playwright. Keep existing sample PNG/SVG output unchanged unless a change is meant to alter rendering; confirm with `npx tsx scripts/render-samples.ts` and diff `docs/samples/`. CI fails when the sample SVGs change, and checks that frames without text render the same PNG on Ubuntu, Windows and macOS (`scripts/render-parity.ts`). To measure the MCP tool list size, run `npm run measure:mcp`.

## Pull requests

- One focused change per PR against `main`.
- Add tests for security and export path behavior.
- User-facing strings, docs, and sample names are English.
- Do not add compatibility flags or feature switches for removed behavior.
