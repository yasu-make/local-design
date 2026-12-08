/**
 * Renders sample PNGs/SVGs for the README and pull request.
 * Run: npx tsx scripts/render-samples.ts
 */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { firstFrame } from "../src/core/document.js";
import { loadDocumentFile } from "../src/core/io.js";
import { exportFramePng } from "../src/core/png.js";
import { frameToSvg } from "../src/core/svg.js";
import type { DesignDocument } from "../src/core/types.js";
import { sampleDocs } from "./sample-docs.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "docs/samples");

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

await mkdir(OUT, { recursive: true });
for (const [name, doc, sizes] of sampleDocs()) {
  await writeSample(name, doc, sizes);
}

const v01 = await loadDocumentFile(path.join(ROOT, "fixtures/render.design.json"));
await writeFile(path.join(OUT, "v0.1-render.png"), exportFramePng(firstFrame(v01)));

process.stdout.write(`Wrote samples to ${OUT}\n`);
