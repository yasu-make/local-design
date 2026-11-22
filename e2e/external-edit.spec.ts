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
  const seed = addNodes(createEmptyDocument("監視"), [
    { type: "rect", name: "元の矩形", x: 20, y: 20, width: 40, height: 30, fill: "#888888" },
  ]);
  await saveDocumentFile(file, seed.document);

  await page.goto(`/?file=${encodeURIComponent(file)}`);
  await expect(page.getByTestId("frame-surface")).toBeVisible();
  await expect(page.locator('[data-testid="layer-panel"] input').first()).toHaveValue("元の矩形");
  await expect(page.locator('[data-testid="layer-panel"] input[value="外部矩形"]')).toHaveCount(0);

  await runCli([
    "add-node",
    file,
    "--type",
    "ellipse",
    "--name",
    "外部楕円",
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
  await runCli(["update-node", file, seed.nodes[0].id, "--name", "外部矩形", "--fill", "#E03131"]);

  await expect(page.locator('[data-testid="layer-panel"] input[value="外部矩形"]')).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('[data-testid="layer-panel"] input[value="外部楕円"]')).toBeVisible();
  await expect(page.locator('[data-testid="layer-panel"] input[value="元の矩形"]')).toHaveCount(0);
  await page.locator("[data-testid^='layer-rect_']").click();
  await expect(page.getByTestId("prop-fill")).toHaveValue("#E03131");
});
