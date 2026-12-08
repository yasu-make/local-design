import { expect, test } from "@playwright/test";
import { copyFile, mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { addNodes, createEmptyDocument } from "../src/core/document.js";
import { saveDocumentFile } from "../src/core/io.js";
import { documentFontFiles, refreshDocumentTextMetrics } from "../src/core/text-measure.js";

const BANGERS = path.join(process.cwd(), "tests/fixtures/fonts/bangers/Bangers-Regular.ttf");

test("editor loads the document's own fonts and shows missing-font warnings", async ({ page }) => {
  const dir = path.join(os.tmpdir(), `ld-e2e-fonts-${Date.now()}-${Math.random().toString(16).slice(2)}`);
  await mkdir(path.join(dir, "fonts"), { recursive: true });
  await copyFile(BANGERS, path.join(dir, "fonts/Bangers-Regular.ttf"));
  const file = path.join(dir, "fonts.design.json");
  const { document: doc, nodes } = addNodes(createEmptyDocument({ frame: { width: 640, height: 240, fill: "#ffffff" } }), [
    { type: "text", content: "POW 忘年会", fontFamily: "Bangers", fontSize: 56, fill: "#000000", x: 40, y: 40 },
    { type: "text", content: "GO", fontFamily: "No Such Font", fontSize: 56, fill: "#000000", x: 40, y: 140 },
  ]);
  // Measured as save and export do, so the file carries the runs export draws.
  refreshDocumentTextMetrics(doc, await documentFontFiles(file));
  await saveDocumentFile(file, doc);
  const [bangers, missing] = nodes;

  await page.goto(`/?file=${encodeURIComponent(file)}`);
  await expect.poll(() => page.evaluate(() => document.fonts.check("56px Bangers"))).toBe(true);
  // Bangers lacks the kanji: they are drawn as a run of their own (in a fallback font), as in export.
  const runs = page.locator(`[data-node-id='${bangers.id}'] text`).first().locator("tspan");
  await expect(runs.first()).toHaveText("POW ");
  await expect(runs.nth(1)).toHaveText("忘年会");
  // A missing family is drawn in Inter, the same as export, and listed as a warning.
  await expect(page.locator(`[data-node-id='${missing.id}'] tspan`).first()).toHaveAttribute("font-family", "Inter");
  const warning = page.getByTestId("panel-warnings").locator("[data-testid='warning-item'][data-code='font_missing']");
  await expect(warning).toHaveText(/Font "No Such Font" not found; drawn in Inter/);
  await warning.click();
  await expect(page.getByTestId(`layer-${missing.id}`)).toHaveClass(/selected/);
});
