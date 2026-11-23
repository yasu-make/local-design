import { expect, test, type Locator } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { addNodes, createEmptyDocument } from "../src/core/document.js";
import { saveDocumentFile } from "../src/core/io.js";
import type { DesignDocument } from "../src/core/types.js";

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
