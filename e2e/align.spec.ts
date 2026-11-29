import { expect, test } from "@playwright/test";
import { mkdir, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { addNodes, createEmptyDocument } from "../src/core/document.js";
import { saveDocumentFile } from "../src/core/io.js";

test("Alt+H centers one node in the frame; context menu distributes three", async ({ page }) => {
  const dir = path.join(os.tmpdir(), `ld-e2e-align-${Date.now()}-${Math.random().toString(16).slice(2)}`);
  await mkdir(dir, { recursive: true });
  const file = path.join(dir, "align.design.json");
  const { document, nodes } = addNodes(createEmptyDocument({ frame: { width: 800, height: 600 } }), [
    { type: "rect", name: "a", x: 0, y: 0, width: 100, height: 40 },
    { type: "rect", name: "b", x: 120, y: 100, width: 100, height: 40 },
    { type: "rect", name: "c", x: 600, y: 200, width: 100, height: 40 },
  ]);
  await saveDocumentFile(file, document);
  const [a, b, c] = nodes;

  await page.goto(`/?file=${encodeURIComponent(file)}`);
  await page.locator(`[data-testid='frame-surface'] [data-node-id='${a.id}']`).click();
  await page.keyboard.press("Alt+KeyH");
  await expect.poll(async () => Number(await page.getByTestId("prop-x").inputValue())).toBe(350);

  const onCanvas = (id: string) => page.locator(`[data-testid='frame-surface'] [data-node-id='${id}']`);
  await onCanvas(b.id).click({ modifiers: ["Shift"] });
  await onCanvas(c.id).click({ modifiers: ["Shift"] });
  await onCanvas(c.id).click({ button: "right" });
  await page.getByRole("menuitem", { name: /Distribute horizontal spacing/ }).click();

  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByTestId("status-text")).toHaveText(/Saved/, { timeout: 10_000 });
  const saved = JSON.parse(await readFile(file, "utf8"));
  const xs = Object.fromEntries(saved.pages[0].frames[0].children.map((n: { name: string; x: number }) => [n.name, n.x]));
  // After centering, b (120..220) and c (600..700) are the outer nodes; a lands with equal gaps.
  expect(xs.b).toBe(120);
  expect(xs.c).toBe(600);
  expect(xs.a).toBe(360);
});
