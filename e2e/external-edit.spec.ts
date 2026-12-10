import { expect, test } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { addNodes, createEmptyDocument } from "../src/core/document.js";
import { saveDocumentFile } from "../src/core/io.js";
import { runCli } from "../tests/helpers.js";

test("external CLI edit appears in the open editor", async ({ page }) => {
  const dir = path.join(os.tmpdir(), `ld-ext-${Date.now()}`);
  await mkdir(dir, { recursive: true });
  const file = path.join(dir, "watch.design.json");
  const seed = addNodes(createEmptyDocument("Watch"), [
    { type: "rect", name: "Original", x: 20, y: 20, width: 40, height: 30, fill: "#888888" },
  ]);
  await saveDocumentFile(file, seed.document);

  await page.goto(`/?file=${encodeURIComponent(file)}`);
  await expect(page.getByTestId("frame-surface")).toBeVisible();
  await expect(page.locator('[data-testid="layer-panel"] input').first()).toHaveValue("Original");
  await expect(page.locator('[data-testid="layer-panel"] input[value="External rect"]')).toHaveCount(0);

  await runCli([
    "add-node",
    file,
    "--type",
    "ellipse",
    "--name",
    "External ellipse",
    "--x",
    "80",
    "--y",
    "20",
    "--width",
    "36",
    "--height",
    "36",
    "--fill",
    "#1971C2",
  ]);
  await runCli(["update-node", file, seed.nodes[0].id, "--name", "External rect", "--fill", "#E03131"]);

  await expect(page.locator('[data-testid="layer-panel"] input[value="External rect"]')).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('[data-testid="layer-panel"] input[value="External ellipse"]')).toBeVisible();
  await expect(page.locator('[data-testid="layer-panel"] input[value="Original"]')).toHaveCount(0);
  await page.locator("[data-testid^='layer-rect_']").click();
  await expect(page.getByTestId("prop-fill")).toHaveValue("#E03131");
});

test("dirty editor shows a conflict on external edit and reload restores the file", async ({ page }) => {
  const dir = path.join(os.tmpdir(), `ld-conflict-${Date.now()}`);
  await mkdir(dir, { recursive: true });
  const file = path.join(dir, "conflict.design.json");
  const seed = addNodes(createEmptyDocument("Conflict"), [
    { type: "rect", name: "Original", x: 20, y: 20, width: 40, height: 30, fill: "#888888" },
  ]);
  await saveDocumentFile(file, seed.document);

  await page.goto(`/?file=${encodeURIComponent(file)}`);
  await expect(page.getByTestId("frame-surface")).toBeVisible();
  await page.getByTestId("frame-name").click();
  await page.getByTestId("frame-name").press("End");
  await page.keyboard.type(" editing");
  // Enter commits the name and keeps focus, so autosave waits.
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("status-text")).toHaveText("Unsaved");
  await expect(page.getByTestId("frame-name")).toHaveValue(/ editing/);

  await runCli(["update-node", file, seed.nodes[0].id, "--name", "External rect"]);

  await expect(page.getByTestId("error-text")).toContainText("disk", { timeout: 10_000 });
  await expect(page.getByRole("button", { name: "Reload" })).toBeVisible();
  await expect(page.getByTestId("conflict-reload")).toBeVisible();
  await expect(page.locator('[data-testid="layer-panel"] input[value="External rect"]')).toHaveCount(0);
  await expect(page.getByTestId("frame-name")).toHaveValue(/ editing/);

  await page.getByTestId("conflict-reload").click();
  await expect(page.locator('[data-testid="layer-panel"] input[value="External rect"]')).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId("frame-name")).not.toHaveValue(/ editing/);
  await expect(page.getByTestId("error-text")).toHaveCount(0);
});
