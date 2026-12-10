import { expect, test } from "@playwright/test";
import { mkdir, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { addNodes, createEmptyDocument, firstFrame } from "../src/core/document.js";
import { saveDocumentFile } from "../src/core/io.js";

test("pattern fill from the panel; editing a master updates instances; detach", async ({ page }) => {
  const dir = path.join(os.tmpdir(), `ld-e2e-comic-${Date.now()}-${Math.random().toString(16).slice(2)}`);
  await mkdir(dir, { recursive: true });
  const file = path.join(dir, "comic.design.json");
  const base = addNodes(createEmptyDocument("Comic"), [
    { type: "rect", name: "panel", x: 20, y: 20, width: 120, height: 80, fill: "#ffd400" },
    { type: "group", name: "hero", component: true, children: [{ type: "rect", name: "body", x: 200, y: 20, width: 40, height: 60, fill: "#0000ff" }] },
  ]);
  const master = firstFrame(base.document).children[1];
  const placed = addNodes(base.document, [{ type: "group", x: 100, y: 0, instanceOf: master.id }]);
  await saveDocumentFile(file, placed.document);
  const [panel] = base.nodes;
  const instance = placed.nodes[0];
  const body = master.type === "group" ? master.children[0] : master;

  await page.goto(`/?file=${encodeURIComponent(file)}`);
  await page.getByTestId(`layer-${panel.id}`).click();
  await page.getByTestId("prop-fill-kind").selectOption("pattern");
  await expect(page.locator("[data-testid='frame-surface'] pattern")).toHaveCount(1);

  // Edit the master's child: the instance copy follows in the same commit.
  await page.getByTestId(`layer-${master.id}`).click();
  await page.getByTestId(`layer-${body.id}`).click();
  await page.getByTestId("prop-fill").fill("#00ff00");
  await page.getByTestId("prop-fill").press("Enter");
  await expect(page.locator(`[data-node-id='${instance.id}~${body.id}'] rect`)).toHaveAttribute("fill", "#00ff00");

  await page.getByTestId(`layer-${instance.id}`).click();
  await expect(page.getByTestId("prop-instance")).toContainText("hero");
  await page.getByTestId("prop-detach-instance").click();
  await expect(page.getByTestId("prop-component")).toBeVisible();

  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByTestId("status-text")).toHaveText(/Saved/, { timeout: 10_000 });
  const saved = JSON.parse(await readFile(file, "utf8"));
  const [savedPanel, , savedInstance] = saved.pages[0].frames[0].children;
  expect(savedPanel.fill.type).toBe("pattern");
  expect(savedInstance.instanceOf).toBeUndefined();
  expect(savedInstance.children[0].fill).toBe("#00ff00");
  expect(savedInstance.children[0].locked).toBe(false);
});
