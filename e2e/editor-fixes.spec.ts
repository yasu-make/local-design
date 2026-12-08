import { expect, test, type Page } from "@playwright/test";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { addNodes, createEmptyDocument, groupNodes } from "../src/core/document.js";
import { saveDocumentFile } from "../src/core/io.js";
import type { DesignDocument } from "../src/core/types.js";
import { tempDir } from "../tests/helpers.js";

async function openDoc(page: Page, doc: DesignDocument, name: string): Promise<void> {
  const file = path.join(await tempDir("ld-e2e-fixes-"), name);
  await saveDocumentFile(file, doc);
  await page.goto(`/?file=${encodeURIComponent(file)}`);
  await expect(page.getByTestId("frame-surface")).toBeVisible();
}

function oneRect() {
  return addNodes(createEmptyDocument("Errors"), [
    { type: "rect", name: "Box", x: 40, y: 40, width: 80, height: 50, fill: "#E03131" },
  ]);
}

const layers = (page: Page) => page.locator("[data-testid^='layer-rect_']");

async function openExportDialog(page: Page): Promise<void> {
  await page.route("**/api/export/dialog", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ saveFile: true, folder: true }) }),
  );
  await page.getByTestId("export-button").click();
  await expect(page.getByTestId("export-dialog")).toBeVisible();
}

test("Group across different parents shows why from the keyboard, toolbar, and menu", async ({ page }) => {
  const seeded = addNodes(createEmptyDocument("Group"), [
    { type: "rect", name: "A", x: 20, y: 20, width: 40, height: 30, fill: "#E03131" },
    { type: "rect", name: "B", x: 80, y: 20, width: 40, height: 30, fill: "#1971C2" },
  ]);
  const [a, b] = seeded.nodes;
  const grouped = groupNodes(seeded.document, [a.id]);
  await openDoc(page, grouped.document, "group-parents.design.json");
  // The type icon selects the row without focusing the name field (which keeps its own keys).
  const selectBoth = async () => {
    await page.getByTestId(`layer-${a.id}`).locator(".layer-type").click();
    await page.getByTestId(`layer-${b.id}`).locator(".layer-type").click({ modifiers: ["Shift"] });
    await expect(page.locator(".layer.selected")).toHaveCount(2);
  };
  const error = page.getByTestId("error-text");

  await selectBoth();
  await page.keyboard.press("ControlOrMeta+g");
  await expect(error).toContainText("same parent");
  await expect(page.locator("[data-testid^='layer-group_']")).toHaveCount(1);

  await page.reload();
  await selectBoth();
  await expect(error).toHaveCount(0);
  await page.getByTestId("group-button").click();
  await expect(error).toContainText("same parent");

  await page.getByTestId(`layer-${b.id}`).locator(".layer-type").click({ button: "right" });
  await expect(page.getByRole("menuitem", { name: "Group", exact: true })).toBeDisabled();
});

test("a file that is not an image shows an error and adds nothing", async ({ page }) => {
  await openDoc(page, createEmptyDocument("Image"), "broken-image.design.json");
  await page.getByRole("button", { name: "Image" }).click();
  await page.locator('input[type="file"]').setInputFiles({
    name: "broken.png",
    mimeType: "image/png",
    buffer: Buffer.from("not a png"),
  });
  await expect(page.getByTestId("error-text")).toHaveText("Failed to load image");
  await expect(page.locator("[data-testid^='layer-image_']")).toHaveCount(0);
});

test("Backspace in the Blend select does not delete the node", async ({ page }) => {
  await openDoc(page, oneRect().document, "blend-backspace.design.json");
  await layers(page).click();
  await page.getByTestId("prop-blend").focus();
  await page.keyboard.press("Backspace");
  await expect(layers(page)).toHaveCount(1);
});

test("shortcuts are off while the export dialog is open, and Escape closes it", async ({ page }) => {
  await openDoc(page, oneRect().document, "modal-shortcuts.design.json");
  await layers(page).click();
  await openExportDialog(page);
  await page.getByTestId("export-dialog").getByRole("heading").click();
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("export-dialog")).toHaveCount(0);
  await expect(layers(page)).toHaveCount(1);
});

test("a later successful preview clears the earlier preview error", async ({ page }) => {
  let fail = true;
  await page.route("**/api/export/preview", (route) =>
    fail
      ? route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ error: "Preview broke" }) })
      : route.continue(),
  );
  await openDoc(page, oneRect().document, "preview-error.design.json");
  await openExportDialog(page);
  await expect(page.getByTestId("export-inline-error")).toHaveText("Preview broke");
  fail = false;
  await page.getByTestId("export-size").fill("2x");
  await expect(page.getByTestId("export-preview-image")).toBeVisible();
  await expect(page.getByTestId("export-inline-error")).toHaveCount(0);
});

test("a non-JSON error from the save dialog shows the fallback message", async ({ page }) => {
  await page.route("**/api/export/choose-file", (route) =>
    route.fulfill({ status: 502, contentType: "text/html", body: "<html>Bad gateway</html>" }),
  );
  await openDoc(page, oneRect().document, "choose-html.design.json");
  await openExportDialog(page);
  await page.getByTestId("export-choose").click();
  await expect(page.getByTestId("export-inline-error")).toHaveText("Export failed.");
});

test("a broken document shows its file name, not the full path", async ({ page }) => {
  const dir = await tempDir("ld-e2e-fixes-");
  const file = path.join(dir, "broken.design.json");
  await writeFile(file, "{ not json", "utf8");
  await page.goto(`/?file=${encodeURIComponent(file)}`);
  await expect(page.getByTestId("error-text")).toHaveText("Invalid JSON in broken.design.json");
});

test("sidebar export names a multi-selection by count", async ({ page }) => {
  const seeded = addNodes(createEmptyDocument("Count"), [
    { type: "rect", name: "A", x: 20, y: 20, width: 40, height: 30, fill: "#E03131" },
    { type: "rect", name: "B", x: 80, y: 20, width: 40, height: 30, fill: "#1971C2" },
  ]);
  await openDoc(page, seeded.document, "selected-count.design.json");
  for (const [index, node] of seeded.nodes.entries()) {
    await page.locator(`[data-testid="frame-surface"] [data-node-id="${node.id}"]`).click(index ? { modifiers: ["Shift"] } : {});
  }
  await expect(page.getByTestId("export-sidebar-target")).toHaveText("2 selected");
});

test("Union from the context menu runs in the editor bundle", async ({ page }) => {
  const seeded = addNodes(createEmptyDocument("Union"), [
    { type: "rect", name: "A", x: 20, y: 20, width: 40, height: 30, fill: "#E03131" },
    { type: "ellipse", name: "B", x: 40, y: 20, width: 40, height: 30, fill: "#E03131" },
  ]);
  await openDoc(page, seeded.document, "union.design.json");
  const icon = (id: string) => page.getByTestId(`layer-${id}`).locator(".layer-type");
  await icon(seeded.nodes[0].id).click();
  await icon(seeded.nodes[1].id).click({ modifiers: ["Shift"] });
  await icon(seeded.nodes[1].id).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Union" }).click();
  await expect(page.locator("[data-testid^='layer-path_']")).toHaveCount(1);
  await expect(page.locator("[data-testid^='layer-rect_'], [data-testid^='layer-ellipse_']")).toHaveCount(0);
});
