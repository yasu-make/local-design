/**
 * Compares PNG output across operating systems (CI job render-parity).
 *   npx tsx scripts/render-parity.ts render <outDir>
 *       Renders a fixed set of frames to <outDir>/<case>.png and writes manifest.json.
 *   npx tsx scripts/render-parity.ts compare <diffDir> <baseDir> <otherDir...>
 *       Counts differing pixels against <baseDir>, writes diff images and a Markdown table
 *       (to $GITHUB_STEP_SUMMARY when set). Exits 1 when a frame without text differs.
 */
import { createHash } from "node:crypto";
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pixelmatch from "pixelmatch";
import { PNG } from "pngjs";
import { flattenNodes } from "../src/core/document.js";
import { loadDocumentFile } from "../src/core/io.js";
import { prepareFrameForExport } from "../src/core/export-prepare.js";
import { exportFramePng } from "../src/core/png.js";
import type { DesignNode, Frame } from "../src/core/types.js";
import { sampleDocs } from "./sample-docs.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DOCUMENTS = ["fixtures/render.design.json", "docs/demo.design.json"];

interface CaseResult {
  name: string;
  text: boolean;
  sha256: string;
}

interface Manifest {
  platform: string;
  cases: CaseResult[];
}

function hasText(nodes: DesignNode[]): boolean {
  return flattenNodes(nodes).some((node) => node.type === "text");
}

function withoutText(nodes: DesignNode[]): DesignNode[] {
  return nodes
    .filter((node) => node.type !== "text")
    .map((node) => (node.type === "group" ? { ...node, children: withoutText(node.children) } : node));
}

async function render(outDir: string): Promise<void> {
  await mkdir(outDir, { recursive: true });
  const jobs: Array<{ name: string; frame: Frame; size: string; documentPath?: string }> = [];
  for (const [name, doc, sizes] of sampleDocs()) {
    for (const size of sizes) jobs.push({ name: `sample-${name}@${size}`, frame: doc.pages[0].frames[0], size });
  }
  for (const relative of DOCUMENTS) {
    const documentPath = path.join(ROOT, relative);
    const doc = await loadDocumentFile(documentPath);
    const base = path.basename(relative, ".design.json");
    for (const frame of doc.pages.flatMap((page) => page.frames)) {
      const name = `${base}-${frame.id}`;
      jobs.push({ name, frame, size: "2x", documentPath });
      if (hasText(frame.children)) {
        jobs.push({ name: `${name}-no-text`, frame: { ...frame, children: withoutText(frame.children) }, size: "2x", documentPath });
      }
    }
  }
  const cases: CaseResult[] = [];
  for (const job of jobs) {
    const prepared = await prepareFrameForExport(job.frame, job.documentPath);
    const png = exportFramePng(prepared.frame, { size: job.size, fontFiles: prepared.fontFiles });
    await writeFile(path.join(outDir, `${job.name}.png`), png);
    cases.push({
      name: job.name,
      text: hasText(job.frame.children),
      sha256: createHash("sha256").update(PNG.sync.read(png).data).digest("hex"),
    });
  }
  const manifest: Manifest = { platform: process.platform, cases };
  await writeFile(path.join(outDir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  process.stdout.write(`Rendered ${cases.length} cases to ${outDir}\n`);
}

async function readManifest(dir: string): Promise<Manifest> {
  return JSON.parse(await readFile(path.join(dir, "manifest.json"), "utf8")) as Manifest;
}

async function compare(diffDir: string, baseDir: string, otherDirs: string[]): Promise<boolean> {
  await mkdir(diffDir, { recursive: true });
  const base = await readManifest(baseDir);
  const others = await Promise.all(otherDirs.map(async (dir) => ({ dir, manifest: await readManifest(dir) })));
  const failures: string[] = [];
  const header = `| case | text | ${others.map((item) => `${item.manifest.platform} vs ${base.platform}`).join(" | ")} |`;
  const rows = [header, `|---|---|${others.map(() => "---|").join("")}`];
  for (const item of base.cases) {
    const cells: string[] = [];
    let a: PNG | undefined;
    for (const other of others) {
      const match = other.manifest.cases.find((entry) => entry.name === item.name);
      const same = match?.sha256 === item.sha256;
      let cell = "0";
      if (!match) cell = "missing";
      else if (!same) {
        a ??= PNG.sync.read(await readFile(path.join(baseDir, `${item.name}.png`)));
        const b = PNG.sync.read(await readFile(path.join(other.dir, `${item.name}.png`)));
        if (b.width !== a.width || b.height !== a.height) cell = `size ${b.width}×${b.height}`;
        else {
          const diff = new PNG({ width: a.width, height: a.height });
          const count = pixelmatch(a.data, b.data, diff.data, a.width, a.height, { threshold: 0, includeAA: true });
          await writeFile(path.join(diffDir, `${item.name}.${other.manifest.platform}-vs-${base.platform}.png`), PNG.sync.write(diff));
          // Pixels can differ only in a fully transparent color, which pixelmatch treats as equal.
          cell = count === 0 ? "0 (RGBA differs)" : `${count} (${((count / (a.width * a.height)) * 100).toFixed(2)}%)`;
        }
      }
      if (!same && !item.text) failures.push(`${item.name}: ${other.manifest.platform} ${cell}`);
      cells.push(cell);
    }
    rows.push(`| ${item.name} | ${item.text ? "yes" : "no"} | ${cells.join(" | ")} |`);
  }
  const summary = [
    "## Render parity",
    "",
    "Differing pixels against the first OS (pixelmatch, threshold 0, anti-aliasing included).",
    "Frames without text must match exactly. Frames with text are reported only.",
    "",
    ...rows,
    "",
    failures.length ? `**Frames without text differ:**\n\n${failures.map((line) => `- ${line}`).join("\n")}` : "All frames without text match.",
    "",
  ].join("\n");
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, summary);
  process.stdout.write(summary);
  return failures.length === 0;
}

const [mode, ...args] = process.argv.slice(2);
if (mode === "render" && args.length === 1) {
  await render(path.resolve(args[0]));
} else if (mode === "compare" && args.length >= 3) {
  const [diffDir, baseDir, ...otherDirs] = args.map((item) => path.resolve(item));
  if (!(await compare(diffDir, baseDir, otherDirs))) process.exitCode = 1;
} else {
  process.stderr.write("Usage: render-parity.ts render <outDir> | compare <diffDir> <baseDir> <otherDir...>\n");
  process.exitCode = 2;
}
