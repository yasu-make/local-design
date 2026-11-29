import { expect, test } from "@playwright/test";
import { mkdir, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { addNodes, createEmptyDocument } from "../src/core/document.js";
import { saveDocumentFile } from "../src/core/io.js";

test("text panel edits align, spacing, multi-line content; save records resvg size", async ({ page }) => {
  const dir = path.join(os.tmpdir(), `ld-e2e-text-${Date.now()}-${Math.random().toString(16).slice(2)}`);
  await mkdir(dir, { recursive: true });
  const file = path.join(dir, "text.design.json");
  const { document, nodes } = addNodes(createEmptyDocument("Text"), [
    { type: "text", content: "WIDE LINE", fontSize: 48, fontWeight: 900, x: 40, y: 40 },
  ]);
  await saveDocumentFile(file, document);
  const id = nodes[0].id;

  await page.goto(`/?file=${encodeURIComponent(file)}`);
  await page.getByTestId(`layer-${id}`).click();
  await page.getByTestId("prop-content").fill("WIDE LINE\nI");
  await page.getByTestId("prop-text-align").selectOption("center");
  await page.getByTestId("prop-letter-spacing").fill("4");
  await page.getByTestId("prop-line-height").fill("1.5");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByTestId("status-text")).toHaveText(/Saved/, { timeout: 10_000 });

  const saved = JSON.parse(await readFile(file, "utf8"));
  const text = saved.pages[0].frames[0].children[0];
  expect(text.content).toBe("WIDE LINE\nI");
  expect(text.textAlign).toBe("center");
  expect(text.letterSpacing).toBe(4);
  expect(text.lineHeight).toBe(1.5);
  expect(text.metrics.lineX[1]).toBeGreaterThan(50);
  expect(text.width).toBeCloseTo(text.metrics.box[2], 1);
  // Second line tspan is centered under the first.
  await expect(page.locator(`[data-node-id='${id}'] tspan`).nth(1)).toHaveAttribute("y", "120");
});
