/**
 * Renders sample PNGs/SVGs for the README and pull request.
 * Run: npx tsx scripts/render-samples.ts
 */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  addNodes,
  createEmptyDocument,
  firstFrame,
  groupNodes,
  updateNodes,
} from "../src/core/document.js";
import { loadDocumentFile } from "../src/core/io.js";
import { exportFramePng } from "../src/core/png.js";
import { frameToSvg } from "../src/core/svg.js";
import type { AddNodeInput, DesignDocument, Effect, Paint } from "../src/core/types.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "docs/samples");

function radial(cx: number, cy: number, r: number, stops: Array<[number, string]>): Paint {
  return { type: "radial", cx, cy, r, stops: stops.map(([offset, color]) => ({ offset, color })) };
}

function linear(angle: number, stops: Array<[number, string]>): Paint {
  return { type: "linear", angle, stops: stops.map(([offset, color]) => ({ offset, color })) };
}

function outline(stroke = "#1a1a1a", strokeWidth = 14) {
  return { stroke, strokeWidth, strokeLineJoin: "round" as const };
}

function glow(color: string, blur = 12, spread = 2, opacity = 0.85): Effect {
  return { type: "outerGlow", blur, spread, color, opacity };
}

function innerShade(): Effect {
  return { type: "innerShadow", x: 0, y: 8, blur: 10, color: "#000000", opacity: 0.28 };
}

function wrapIcon(name: string, body: AddNodeInput[], size = 256, glowColor = "#ffe08a"): DesignDocument {
  let doc = createEmptyDocument({
    name,
    frame: { name, width: size, height: size, fill: null },
  });
  const added = addNodes(doc, body);
  const grouped = groupNodes(
    added.document,
    added.nodes.map((node) => node.id),
  );
  doc = updateNodes(grouped.document, [
    {
      id: grouped.group.id,
      patch: {
        outline: outline("#1c1c1c", size >= 400 ? 18 : 12),
        effects: [glow(glowColor, 10, 1, 0.55), innerShade()],
      },
    },
  ]);
  return doc;
}

function gemDoc(): DesignDocument {
  return wrapIcon(
    "Gem",
    [
      {
        type: "path",
        x: 56,
        y: 32,
        width: 400,
        height: 448,
        d: "M 200 8 L 360 160 L 200 440 L 40 160 Z",
        fill: radial(0.4, 0.28, 0.75, [
          [0, "#d4f4ff"],
          [0.4, "#3d8bfd"],
          [1, "#143a9a"],
        ]),
      },
    ],
    512,
    "#7ad7ff",
  );
}

function coinDoc(): DesignDocument {
  return wrapIcon("Coin", [
    {
      type: "ellipse",
      x: 28,
      y: 28,
      width: 200,
      height: 200,
      fill: radial(0.35, 0.28, 0.7, [
        [0, "#ffe9a0"],
        [0.45, "#f5c542"],
        [1, "#b8860b"],
      ]),
    },
    {
      type: "ellipse",
      x: 58,
      y: 58,
      width: 140,
      height: 140,
      fill: null,
      stroke: "#d4a017",
      strokeWidth: 10,
      strokeAlign: "inside",
    },
    {
      type: "path",
      x: 88,
      y: 80,
      width: 80,
      height: 80,
      d: "M 40 4 L 50 28 L 76 28 L 55 44 L 63 70 L 40 54 L 17 70 L 25 44 L 4 28 L 30 28 Z",
      fill: radial(0.45, 0.3, 0.7, [
        [0, "#fff6d0"],
        [1, "#c99212"],
      ]),
    },
  ]);
}

function heartDoc(): DesignDocument {
  return wrapIcon("Heart", [
    {
      type: "path",
      x: 28,
      y: 36,
      width: 200,
      height: 184,
      d: "M 100 176 C 18 110 8 42 100 72 C 192 42 182 110 100 176 Z",
      fill: radial(0.4, 0.28, 0.75, [
        [0, "#ffb3c1"],
        [0.4, "#e03131"],
        [1, "#8b1111"],
      ]),
    },
  ], 256, "#ff8fab");
}

function starDoc(): DesignDocument {
  return wrapIcon("Star", [
    {
      type: "path",
      x: 24,
      y: 28,
      width: 208,
      height: 200,
      d: "M 104 8 L 128 76 L 200 76 L 142 118 L 164 188 L 104 148 L 44 188 L 66 118 L 8 76 L 80 76 Z",
      fill: radial(0.4, 0.28, 0.7, [
        [0, "#fff4b0"],
        [0.45, "#fcc419"],
        [1, "#e67700"],
      ]),
    },
  ], 256, "#ffe066");
}

function boltDoc(): DesignDocument {
  return wrapIcon("Energy", [
    {
      type: "path",
      x: 72,
      y: 24,
      width: 112,
      height: 208,
      d: "M 88 4 L 20 116 L 60 116 L 24 204 L 108 88 L 68 88 Z",
      fill: radial(0.4, 0.25, 0.8, [
        [0, "#fff3bf"],
        [0.4, "#ffd43b"],
        [1, "#f08c00"],
      ]),
    },
  ], 256, "#ffd43b");
}

function shineDoc(): DesignDocument {
  return wrapIcon(
    "Shine",
    [
      {
        type: "ellipse",
        x: 28,
        y: 28,
        width: 200,
        height: 200,
        fill: radial(0.35, 0.3, 0.7, [
          [0, "#fff4d0"],
          [0.45, "#f5c542"],
          [1, "#b45309"],
        ]),
      },
      {
        type: "ellipse",
        x: 52,
        y: 44,
        width: 152,
        height: 88,
        role: "decor",
        seam: false,
        fill: linear(90, [
          [0, "#ffffffdd"],
          [0.42, "#ffffffdd"],
          [0.42, "#ffffff00"],
          [1, "#ffffff00"],
        ]),
      },
    ],
    256,
    "#ffe08a",
  );
}

function gradientsDoc(): DesignDocument {
  return addNodes(createEmptyDocument({ frame: { name: "Gradients", width: 160, height: 80, fill: "#ffffff" } }), [
    {
      type: "rect",
      x: 8,
      y: 8,
      width: 64,
      height: 64,
      fill: linear(0, [
        [0, "#ff0000"],
        [1, "#0000ff"],
      ]),
    },
    {
      type: "ellipse",
      x: 88,
      y: 8,
      width: 64,
      height: 64,
      fill: radial(0.35, 0.3, 0.7, [
        [0, "#ffffff"],
        [1, "#114488"],
      ]),
    },
  ]).document;
}

function effectsDoc(): DesignDocument {
  return addNodes(createEmptyDocument({ frame: { name: "Effects", width: 140, height: 80, fill: "#ffffff" } }), [
    {
      type: "rect",
      x: 24,
      y: 12,
      width: 40,
      height: 40,
      fill: "#3b5bdb",
      effects: [{ type: "dropShadow", x: 4, y: 6, blur: 4, color: "#000000", opacity: 0.55 }],
    },
    {
      type: "ellipse",
      x: 80,
      y: 12,
      width: 40,
      height: 40,
      fill: "#e03131",
      effects: [
        { type: "outerGlow", blur: 5, spread: 1, color: "#ff922b", opacity: 0.9 },
        { type: "innerShadow", x: 0, y: 3, blur: 3, color: "#000000", opacity: 0.45 },
      ],
    },
  ]).document;
}

async function writeSample(name: string, doc: DesignDocument, sizes: string[] = ["1x"]): Promise<void> {
  const frame = firstFrame(doc);
  const svg = frameToSvg(frame, { transparent: frame.fill === null });
  await writeFile(path.join(OUT, `${name}.svg`), svg);
  for (const size of sizes) {
    const png = exportFramePng(frame, { size, transparent: frame.fill === null });
    const suffix = size === "1x" ? "" : `@${size}`;
    await writeFile(path.join(OUT, `${name}${suffix}.png`), png);
  }
}

const docs: Array<[string, DesignDocument, string[]]> = [
  ["gem", gemDoc(), ["1x", "2x"]],
  ["coin", coinDoc(), ["1x", "2x"]],
  ["heart", heartDoc(), ["1x", "2x"]],
  ["star", starDoc(), ["1x", "2x"]],
  ["energy", boltDoc(), ["1x", "2x"]],
  ["gradients", gradientsDoc(), ["1x", "2x"]],
  ["effects", effectsDoc(), ["1x", "2x"]],
  ["shine", shineDoc(), ["1x", "2x"]],
];

await mkdir(OUT, { recursive: true });
for (const [name, doc, sizes] of docs) {
  await writeSample(name, doc, sizes);
}

const v01 = await loadDocumentFile(path.join(ROOT, "fixtures/render.design.json"));
await writeFile(path.join(OUT, "v0.1-render.png"), exportFramePng(firstFrame(v01)));

process.stdout.write(`Wrote samples to ${OUT}\n`);
