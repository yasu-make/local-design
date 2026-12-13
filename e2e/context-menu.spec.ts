import { expect, test, type Locator } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { addNodes, createEmptyDocument } from "../src/core/document.js";
import { saveDocumentFile } from "../src/core/io.js";
import type { DesignDocument } from "../src/core/types.js";
import { TINY_RED_PNG } from "../tests/helpers.js";

async function saveDoc(doc: DesignDocument, name: string): Promise<string> {
  const dir = path.join(os.tmpdir(), `ld-e2e-${Date.now()}-${Math.random().toString(16).slice(2)}`);
  await mkdir(dir, { recursive: true });
  const file = path.join(dir, name);
  await saveDocumentFile(file, doc);
  return file;
}

async function contextMenuPrevented(locator: Locator): Promise<boolean> {
  return locator.evaluate((el) => {
    const event = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      button: 2,
      clientX: 120,
      clientY: 120,
    });
    el.dispatchEvent(event);
    return event.defaultPrevented;
  });
}

test("right-click a node shows a custom menu and prevents the browser default", async ({ page }) => {
  const seeded = addNodes(createEmptyDocument("Context"), [
    { type: "rect", name: "Box", x: 40, y: 40, width: 80, height: 50, fill: "#E03131" },
  ]);
  const [rect] = seeded.nodes;
  const file = await saveDoc(seeded.document, "context-node.design.json");
  await page.goto(`/?file=${encodeURIComponent(file)}`);
  await expect(page.getByTestId("frame-surface")).toBeVisible();

  const node = page.locator(`[data-testid="frame-surface"] [data-node-id="${rect.id}"]`);
  expect(await contextMenuPrevented(node)).toBe(true);
  await expect(page.getByTestId("context-menu")).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Duplicate" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Delete" })).toBeVisible();
});

test("Duplicate from the menu adds a node", async ({ page }) => {
  const seeded = addNodes(createEmptyDocument("Duplicate"), [
    { type: "rect", name: "Box", x: 40, y: 40, width: 80, height: 50, fill: "#E03131" },
  ]);
  const [rect] = seeded.nodes;
  const file = await saveDoc(seeded.document, "context-dup.design.json");
  await page.goto(`/?file=${encodeURIComponent(file)}`);
  await expect(page.locator("[data-testid^='layer-rect_']")).toHaveCount(1);

  await page.locator(`[data-testid="frame-surface"] [data-node-id="${rect.id}"]`).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Duplicate" }).click();
  await expect(page.getByTestId("context-menu")).toHaveCount(0);
  await expect(page.locator("[data-testid^='layer-rect_']")).toHaveCount(2);
});

test("Delete from the menu removes the node", async ({ page }) => {
  const seeded = addNodes(createEmptyDocument("Delete"), [
    { type: "rect", name: "Box", x: 40, y: 40, width: 80, height: 50, fill: "#E03131" },
  ]);
  const [rect] = seeded.nodes;
  const file = await saveDoc(seeded.document, "context-del.design.json");
  await page.goto(`/?file=${encodeURIComponent(file)}`);
  await page.locator(`[data-testid="frame-surface"] [data-node-id="${rect.id}"]`).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await expect(page.locator("[data-testid^='layer-rect_']")).toHaveCount(0);
  await expect(page.getByTestId("context-menu")).toHaveCount(0);
});

test("Group from the menu on a multi-selection", async ({ page }) => {
  const seeded = addNodes(createEmptyDocument("Group"), [
    { type: "rect", name: "A", x: 30, y: 30, width: 40, height: 30, fill: "#E03131" },
    { type: "rect", name: "B", x: 90, y: 30, width: 40, height: 30, fill: "#1971C2" },
  ]);
  const [first, second] = seeded.nodes;
  const file = await saveDoc(seeded.document, "context-group.design.json");
  await page.goto(`/?file=${encodeURIComponent(file)}`);
  await page.locator(`[data-testid="frame-surface"] [data-node-id="${first.id}"]`).click();
  await page.locator(`[data-testid="frame-surface"] [data-node-id="${second.id}"]`).click({ modifiers: ["Shift"] });
  await page.locator(`[data-testid="frame-surface"] [data-node-id="${second.id}"]`).click({ button: "right" });
  await expect(page.getByRole("menuitem", { name: "Group", exact: true })).toBeVisible();
  await page.getByRole("menuitem", { name: "Group", exact: true }).click();
  await expect(page.locator("[data-testid^='layer-group_']")).toHaveCount(1);
});

test("Escape closes the context menu", async ({ page }) => {
  const seeded = addNodes(createEmptyDocument("Escape"), [
    { type: "rect", name: "Box", x: 40, y: 40, width: 80, height: 50, fill: "#E03131" },
  ]);
  const [rect] = seeded.nodes;
  const file = await saveDoc(seeded.document, "context-esc.design.json");
  await page.goto(`/?file=${encodeURIComponent(file)}`);
  await page.locator(`[data-testid="frame-surface"] [data-node-id="${rect.id}"]`).click({ button: "right" });
  await expect(page.getByTestId("context-menu")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("context-menu")).toHaveCount(0);
});

test("right-click a layer row shows the same custom menu", async ({ page }) => {
  const seeded = addNodes(createEmptyDocument("Layers"), [
    { type: "rect", name: "Box", x: 40, y: 40, width: 80, height: 50, fill: "#E03131" },
  ]);
  const [rect] = seeded.nodes;
  const file = await saveDoc(seeded.document, "context-layer.design.json");
  await page.goto(`/?file=${encodeURIComponent(file)}`);
  const layer = page.getByTestId(`layer-${rect.id}`);
  await expect(layer).toBeVisible();
  expect(await contextMenuPrevented(layer)).toBe(true);
  await expect(page.getByTestId("context-menu")).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Duplicate" })).toBeVisible();
});

test("right-click in an input keeps the native context menu", async ({ page }) => {
  const seeded = addNodes(createEmptyDocument("Input"), [
    { type: "rect", name: "Box", x: 40, y: 40, width: 80, height: 50, fill: "#E03131" },
  ]);
  const file = await saveDoc(seeded.document, "context-input.design.json");
  await page.goto(`/?file=${encodeURIComponent(file)}`);
  await page.locator("[data-testid^='layer-rect_']").click();
  const field = page.getByTestId("prop-x");
  await expect(field).toBeVisible();
  expect(await contextMenuPrevented(field)).toBe(false);
  await expect(page.getByTestId("context-menu")).toHaveCount(0);

  const layerName = page.getByTestId(`layer-name-${seeded.nodes[0].id}`);
  expect(await contextMenuPrevented(layerName)).toBe(false);
  await expect(page.getByTestId("context-menu")).toHaveCount(0);
});

test("menu flips near the right and bottom edge of the window", async ({ page }) => {
  const seeded = addNodes(createEmptyDocument("Flip"), [
    { type: "rect", name: "Box", x: 40, y: 40, width: 80, height: 50, fill: "#E03131" },
  ]);
  const file = await saveDoc(seeded.document, "context-flip.design.json");
  await page.goto(`/?file=${encodeURIComponent(file)}`);
  await expect(page.getByTestId("canvas-viewport")).toBeVisible();

  const clickX = 1276;
  const clickY = 796;
  await page.getByTestId("canvas-viewport").evaluate(
    (el, point) => {
      el.dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          button: 2,
          clientX: point.x,
          clientY: point.y,
        }),
      );
    },
    { x: clickX, y: clickY },
  );

  const menu = page.getByTestId("context-menu");
  await expect(menu).toBeVisible();
  const box = await menu.boundingBox();
  if (!box) throw new Error("context menu box missing");
  const viewport = page.viewportSize();
  if (!viewport) throw new Error("viewport missing");
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
  expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
  expect(box.x).toBeLessThan(clickX);
  expect(box.y).toBeLessThan(clickY);
});

test("Export selection opens the new export dialog on the selection target", async ({ page }) => {
  const seeded = addNodes(
    createEmptyDocument({ name: "Export", frame: { width: 400, height: 300, fill: "#ffffff" } }),
    [{ type: "rect", name: "Box", x: 40, y: 40, width: 80, height: 50, fill: "#E03131" }],
  );
  const [rect] = seeded.nodes;
  const file = await saveDoc(seeded.document, "context-export-sel.design.json");
  await page.route("**/api/export/dialog", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ saveFile: true, folder: true }) }),
  );
  await page.goto(`/?file=${encodeURIComponent(file)}`);
  await page.locator(`[data-testid="frame-surface"] [data-node-id="${rect.id}"]`).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Export selection" }).click();
  await expect(page.getByTestId("export-dialog")).toBeVisible();
  await expect(page.getByTestId("export-target")).toHaveValue("selection");
  await expect(page.getByTestId("export-dims")).toContainText("80 x 50 px");
});

test("Export frame opens the new export dialog on the frame target", async ({ page }) => {
  const seeded = addNodes(
    createEmptyDocument({ name: "Export", frame: { width: 400, height: 300, fill: "#ffffff" } }),
    [{ type: "rect", name: "Box", x: 40, y: 40, width: 80, height: 50, fill: "#E03131" }],
  );
  const file = await saveDoc(seeded.document, "context-export-frame.design.json");
  await page.route("**/api/export/dialog", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ saveFile: true, folder: true }) }),
  );
  await page.goto(`/?file=${encodeURIComponent(file)}`);
  await page.getByTestId("canvas-viewport").evaluate((el) => {
    el.dispatchEvent(
      new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        button: 2,
        clientX: 24,
        clientY: 24,
      }),
    );
  });
  await page.getByRole("menuitem", { name: "Export frame" }).click();
  await expect(page.getByTestId("export-dialog")).toBeVisible();
  await expect(page.getByTestId("export-target")).toHaveValue("frame");
  await expect(page.getByTestId("export-dims")).toContainText("400 x 300 px");
});

test("Vectorize from the menu reopens the vectorize preview for an image", async ({ page }) => {
  const seeded = addNodes(createEmptyDocument({ name: "Vectorize", frame: { width: 80, height: 80, fill: null } }), [
    { type: "image", name: "Dot", src: TINY_RED_PNG, x: 8, y: 8, width: 32, height: 32 },
  ]);
  const [image] = seeded.nodes;
  const file = await saveDoc(seeded.document, "context-vectorize.design.json");
  await page.goto(`/?file=${encodeURIComponent(file)}`);
  await page.getByTestId(`layer-${image.id}`).click();
  await expect(page.getByTestId("vectorize-preview")).toBeVisible({ timeout: 15_000 });
  await page.getByTestId("vectorize-cancel").click();
  await expect(page.getByTestId("vectorize-preview")).toHaveCount(0);

  await page.locator(`[data-testid="frame-surface"] [data-node-id="${image.id}"]`).click({ button: "right" });
  await expect(page.getByTestId("context-menu")).toBeVisible();
  // Deliver a late inspector scroll deterministically, including on hosts with overlay scrollbars.
  await page.getByTestId("property-panel").dispatchEvent("scroll");
  await expect(page.getByTestId("context-menu")).toBeVisible();
  await page.getByRole("menuitem", { name: "Vectorize" }).click();
  await expect(page.getByTestId("vectorize-preview")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId("prop-vectorize-colors")).toBeFocused();
});
