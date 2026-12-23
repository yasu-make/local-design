import { expect, test } from "@playwright/test";
import { mkdir, mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { addFrame, addNodes, createEmptyDocument } from "../src/core/document.js";
import { saveDocumentFile } from "../src/core/io.js";

async function edgeDoc() {
  const dir = path.join(os.tmpdir(), `ld-e2e-warnings-${Date.now()}-${Math.random().toString(16).slice(2)}`);
  await mkdir(dir, { recursive: true });
  const file = path.join(dir, "warnings.design.json");
  // The first layer is the near_edge suggestion target; it sits 2px from the left edge.
  const { document, nodes } = addNodes(createEmptyDocument({ frame: { width: 400, height: 300, fill: "#ffffff" } }), [
    { type: "rect", name: "Edge", x: 2, y: 110, width: 80, height: 80, fill: "#1971c2" },
    { type: "rect", name: "Middle", x: 160, y: 110, width: 80, height: 80, fill: "#e03131" },
  ]);
  await saveDocumentFile(file, document);
  return { file, edge: nodes[0], middle: nodes[1] };
}

test("property panel lists near_edge; clicking it selects the node; warnings refresh after edits", async ({ page }) => {
  const { file, edge, middle } = await edgeDoc();
  await page.goto(`/?file=${encodeURIComponent(file)}`);
  const panel = page.getByTestId("panel-warnings");
  const nearEdge = panel.locator("[data-testid='warning-item'][data-code='near_edge']");
  await expect(panel.locator("summary")).toHaveText("Layout suggestions (2)");
  await expect(nearEdge).toBeHidden();
  await panel.locator("summary").click();
  await expect(nearEdge).toHaveText(/Too close to edge — move \d+px right/);

  await page.getByTestId(`layer-${middle.id}`).click();
  await nearEdge.click();
  await expect(page.getByTestId(`layer-${edge.id}`)).toHaveClass(/selected/);
  await expect(page.getByTestId("prop-x")).toHaveValue("2");

  // Moving the node in clears the warning after autosave (which waits until no input has focus).
  await page.getByTestId("prop-x").fill("60");
  await page.getByTestId("prop-x").press("Enter");
  await page.getByTestId("prop-x").blur();
  await expect(page.getByTestId("status-text")).toHaveText(/Saved/, { timeout: 10_000 });
  await expect(nearEdge).toHaveCount(0, { timeout: 10_000 });
});

test("export dialog shows the small-size review and warnings; clicking a warning closes it and selects", async ({ page }) => {
  const { file, edge } = await edgeDoc();
  await page.goto(`/?file=${encodeURIComponent(file)}`);
  await expect(page.getByTestId("frame-surface")).toBeVisible();
  await page.getByTestId("export-button").click();
  const dialog = page.getByTestId("export-dialog");
  const review = dialog.getByTestId("export-review-image");
  await expect(review).toBeVisible({ timeout: 10_000 });
  // 320w + 160w + 160w gray with 24px padding and gaps.
  await expect.poll(() => review.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(24 + 320 + 24 + 160 + 24 + 160 + 24);

  await dialog.locator("[data-testid='export-warnings'] [data-code='near_edge']").click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId(`layer-${edge.id}`)).toHaveClass(/selected/);
});

test.describe("Japanese editor", () => {
  test.use({ locale: "ja-JP" });

  test("keeps optional suggestions compact and selectable", async ({ page }) => {
    const { file, edge } = await edgeDoc();
    await page.goto(`/?file=${encodeURIComponent(file)}`);
    await expect(page.locator("html")).toHaveAttribute("lang", "ja");
    await expect(page.getByRole("heading", { name: "プロパティ" })).toBeVisible();
    const panel = page.getByTestId("panel-warnings");
    await panel.getByText("配置のヒント (2)").click();
    const item = panel.locator("[data-code='near_edge']");
    await expect(item).toContainText(/右に\d+px/);
    await item.click();
    await expect(page.getByTestId(`layer-${edge.id}`)).toHaveClass(/selected/);
    await expect(panel.locator("summary")).toBeVisible();
    await panel.locator("summary").click();
    await expect(item).toBeHidden();
    await expect(page.getByTestId("prop-x")).toBeInViewport();
    await page.getByTestId("export-button").click();
    await expect(page.getByTestId("export-warnings").locator("[data-code='near_edge']")).toBeVisible();
  });
});

test("many layout hints leave room for properties and Japanese input", async ({ page }) => {
  const { file } = await edgeDoc();
  const { document } = addNodes(createEmptyDocument({ frame: { width: 400, height: 600 } }),
    Array.from({ length: 25 }, (_, i) => ({
      type: "rect" as const, name: `部品${i}`, x: 178, y: 40 + i * 20, width: 20, height: 10,
    })),
  );
  await saveDocumentFile(file, document);
  await page.goto(`/?lang=ja&file=${encodeURIComponent(file)}`);
  const panel = page.getByTestId("panel-warnings");
  await expect(panel.locator("summary")).toHaveText("配置のヒント (25)");
  await panel.locator("summary").click();
  await expect(panel.getByTestId("warning-item").last()).toContainText("部品24");
  const name = page.getByTestId("frame-name");
  await expect(name).toBeInViewport();
  await name.fill("変換中");
  await name.dispatchEvent("keydown", { key: "Enter", isComposing: true });
  await expect(name).toHaveAttribute("data-draft", "true");
  await name.press("Enter");
  await expect(name).toHaveAttribute("data-draft", "false");
});

test("switching frames cancels the previous warning request and checks the new frame", async ({ page }) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "ld-switch-"));
  const file = path.join(dir, "switch.design.json");
  const second = addFrame(createEmptyDocument(), "Next");
  const { document } = addNodes(second.document, [
    { type: "rect", x: 2, y: 60, width: 80, height: 80, fill: "#1971c2" },
  ], second.frame.id);
  await saveDocumentFile(file, document);
  // Hold the first request so the switch always occurs during a pending check.
  const pending = page.waitForRequest("**/api/warnings");
  await page.route("**/api/warnings", () => {}, { times: 1 });
  await page.goto("/?file=" + encodeURIComponent(file));
  const first = await pending;
  const cancelled = page.waitForEvent("requestfailed", request => request === first);
  await page.getByTestId("frame-switcher").click();
  await page.getByTestId("frame-tab-" + second.frame.id).click();
  await cancelled;
  await expect(page.getByTestId("panel-warnings").locator('[data-code="near_edge"]')).toHaveCount(1);
});
