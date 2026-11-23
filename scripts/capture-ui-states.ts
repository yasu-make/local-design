import { chromium } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { addNodes, createEmptyDocument } from "../src/core/document.ts";
import { saveDocumentFile } from "../src/core/io.ts";

const prefix = process.argv[2] ?? "shot";
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outDir = process.argv[3] ?? path.join(repo, "artifacts");
const port = Number(process.env.LOCAL_DESIGN_PORT ?? 4173);

await mkdir(outDir, { recursive: true });

const emptyFile = path.join(os.tmpdir(), `ld-empty-${Date.now()}.design.json`);
await saveDocumentFile(emptyFile, createEmptyDocument("Untitled"));

const shapesFile = path.join(os.tmpdir(), `ld-shapes-${Date.now()}.design.json`);
const seeded = addNodes(createEmptyDocument("Poster"), [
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
    content: "Local vector editor",
    fill: "#7c2d12",
    fontSize: 20,
    fontWeight: 600,
  },
]);
const frame = seeded.document.pages[0].frames[0];
frame.name = "Poster";
frame.width = 640;
frame.height = 400;
frame.fill = "#fff7ed";
await saveDocumentFile(shapesFile, seeded.document);

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });

await page.goto(`http://127.0.0.1:${port}/?file=${encodeURIComponent(emptyFile)}`);
await page.waitForSelector("[data-testid=frame-surface]");
await page.waitForTimeout(400);
await page.screenshot({ path: path.join(outDir, `${prefix}-empty.png`), type: "png" });

await page.goto(`http://127.0.0.1:${port}/?file=${encodeURIComponent(shapesFile)}`);
await page.waitForSelector("[data-testid=frame-surface]");
await page.waitForTimeout(300);
const ids = seeded.nodes.map((node) => node.id);
await page.locator(`[data-node-id="${ids[0]}"]`).click();
await page.locator(`[data-node-id="${ids[2]}"]`).click({ modifiers: ["Shift"] });
await page.locator(`[data-node-id="${ids[3]}"]`).click({ modifiers: ["Shift"] });
await page.waitForTimeout(200);
await page.screenshot({ path: path.join(outDir, `${prefix}-selected.png`), type: "png" });

await browser.close();
console.log("wrote", path.join(outDir, `${prefix}-empty.png`), path.join(outDir, `${prefix}-selected.png`), "from", repo);
