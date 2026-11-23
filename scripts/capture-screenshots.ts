import { chromium } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { addNodes, createEmptyDocument, firstFrame } from "../src/core/document.ts";
import { saveDocumentFile } from "../src/core/io.ts";
import { exportPngOp } from "../src/core/ops.ts";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outDir = path.resolve(process.argv[2] ?? path.join(repo, "artifacts"));
const docsDir = path.join(repo, "docs");
await mkdir(outDir, { recursive: true });
await mkdir(docsDir, { recursive: true });

const file = path.join(docsDir, "demo.design.json");
const doc = createEmptyDocument("Demo");
const frame = firstFrame(doc);
frame.name = "Poster";
frame.width = 640;
frame.height = 400;
frame.fill = "#fff7ed";
const added = addNodes(doc, [
  { type: "rect", name: "Banner", x: 0, y: 0, width: 640, height: 88, fill: "#9a3412", stroke: null },
  {
    type: "text",
    name: "Title",
    x: 28,
    y: 28,
    width: 400,
    height: 40,
    content: "local-design",
    fill: "#fff7ed",
    fontSize: 32,
    fontWeight: 700,
  },
  { type: "rect", name: "Card", x: 40, y: 128, width: 240, height: 200, fill: "#fed7aa", cornerRadius: 16, stroke: null },
  { type: "ellipse", name: "Orb", x: 360, y: 140, width: 220, height: 220, fill: "#fb923c", stroke: null },
  { type: "path", name: "Rule", x: 60, y: 300, width: 200, height: 0, d: "M 0 0 L 200 0", stroke: "#9a3412", strokeWidth: 4 },
  {
    type: "text",
    name: "Caption",
    x: 56,
    y: 160,
    width: 200,
    height: 80,
    content: "A local design tool",
    fill: "#7c2d12",
    fontSize: 20,
    fontWeight: 600,
  },
]);
await saveDocumentFile(file, added.document);
await exportPngOp(file, path.join(outDir, "exported-demo.png"), { size: "1x" });

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
await page.goto(`http://127.0.0.1:4173/?file=${encodeURIComponent(file)}`);
await page.waitForSelector("[data-testid=frame-surface]");
await page.waitForTimeout(400);
await page.locator("[data-testid^=layer-rect_]").first().click();
await page.screenshot({ path: path.join(outDir, "editor.png"), type: "png" });
await browser.close();
console.log("wrote screenshots to", outDir);
