import { expect, test } from "@playwright/test";
import { mkdir, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { addFrame, addNodes, createEmptyDocument } from "../src/core/document.js";
import { saveDocumentFile } from "../src/core/io.js";
import type { DesignDocument, LineNode, PathNode } from "../src/core/types.js";
import { TINY_RED_PNG } from "../tests/helpers.js";

async function saveDoc(doc: DesignDocument, name: string): Promise<string> {
  const dir = path.join(os.tmpdir(), `ld-e2e-${Date.now()}-${Math.random().toString(16).slice(2)}`);
  await mkdir(dir, { recursive: true });
  const file = path.join(dir, name);
  await saveDocumentFile(file, doc);
  return file;
}

async function loadDoc(file: string): Promise<DesignDocument> {
  return JSON.parse(await readFile(file, "utf8")) as DesignDocument;
}

test("line tool drawn up-left stores positive size and endpoints", async ({ page }) => {
  const file = await saveDoc(createEmptyDocument("Line"), "line.design.json");
  await page.goto(`/?file=${encodeURIComponent(file)}`);
  await expect(page.getByTestId("frame-surface")).toBeVisible();
  await page.getByRole("button", { name: "Line" }).click();
  const frame = page.getByTestId("frame-surface");
  const box = await frame.boundingBox();
  if (!box) throw new Error("frame bounding box missing");
  await page.mouse.move(box.x + 160, box.y + 120);
  await page.mouse.down();
  await page.mouse.move(box.x + 40, box.y + 40);
  await page.mouse.up();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByTestId("status-text")).toHaveText(/Saved/, { timeout: 10_000 });
  const saved = await loadDoc(file);
  const line = saved.pages[0].frames[0].children[0] as LineNode;
  expect(line.type).toBe("line");
  expect(line.width).toBeGreaterThan(0);
  expect(line.height).toBeGreaterThan(0);
  expect(line.x1).toBeGreaterThan(line.x2);
  expect(line.y1).toBeGreaterThan(line.y2);
});

test("pen tool drag emits a curve command", async ({ page }) => {
  const file = await saveDoc(createEmptyDocument("Pen"), "pen.design.json");
  await page.goto(`/?file=${encodeURIComponent(file)}`);
  await expect(page.getByTestId("frame-surface")).toBeVisible();
  await page.getByTestId("tool-path").click();
  const frame = page.getByTestId("frame-surface");
  const box = await frame.boundingBox();
  if (!box) throw new Error("frame bounding box missing");
  await page.mouse.move(box.x + 50, box.y + 80);
  await page.mouse.down();
  await page.mouse.move(box.x + 90, box.y + 40);
  await page.mouse.up();
  await page.mouse.move(box.x + 180, box.y + 90);
  await page.mouse.down();
  await page.mouse.move(box.x + 220, box.y + 50);
  await page.mouse.up();
  await expect(page.getByTestId("path-draft")).toBeVisible();
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByTestId("status-text")).toHaveText(/Saved/, { timeout: 10_000 });
  const saved = await loadDoc(file);
  const pathNode = saved.pages[0].frames[0].children[0] as PathNode;
  expect(pathNode.type).toBe("path");
  expect(pathNode.d).toMatch(/[CQ]/);
});

test("UI SVG export supports size spec and transparent PNG preview", async ({ page }) => {
  const seeded = addNodes(createEmptyDocument("Export"), [
    { type: "rect", x: 40, y: 40, width: 60, height: 40, fill: "#E03131" },
  ]);
  const file = await saveDoc(seeded.document, "export-ui.design.json");
  const svgOut = path.join(path.dirname(file), "ui.svg");
  const pngOut = path.join(path.dirname(file), "ui-2x.png");
  await page.route("**/api/export/dialog", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ saveFile: true, folder: true }) }),
  );
  await page.route("**/api/export/choose-file", async (route) => {
    const body = route.request().postDataJSON() as { defaultName?: string };
    const displayPath = body.defaultName?.endsWith(".svg") ? svgOut : pngOut;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ status: "ok", handle: "e2e-file", displayPath }),
    });
  });
  await page.route("**/api/export/svg", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ outPath: svgOut }) }),
  );
  await page.route("**/api/export/png", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ outPath: pngOut }) }),
  );
  await page.goto(`/?file=${encodeURIComponent(file)}`);
  await expect(page.getByTestId("frame-surface")).toBeVisible();

  await page.getByTestId("export-button").click();
  await page.getByTestId("export-kind").selectOption("svg");
  await expect(page.getByTestId("export-preview-image")).toBeVisible({ timeout: 10_000 });
  await page.getByTestId("export-choose").click();
  await expect(page.getByTestId("export-location")).toContainText("ui.svg");
  await page.getByTestId("export-dialog").getByRole("button", { name: "Export" }).click();
  await expect(page.getByTestId("export-dialog")).toHaveCount(0);
  await expect(page.getByTestId("status-text")).toHaveText(/ui\.svg/);

  await page.getByTestId("export-button").click();
  await page.getByTestId("export-kind").selectOption("png");
  await page.getByTestId("export-size").fill("2x");
  await page.getByTestId("export-transparent").check();
  await expect(page.getByTestId("export-dims")).toContainText(
    `${seeded.document.pages[0].frames[0].width * 2} x ${seeded.document.pages[0].frames[0].height * 2} px`,
  );
  await expect(page.getByTestId("export-preview-image")).toBeVisible();
  await page.getByTestId("export-choose").click();
  await expect(page.getByTestId("export-location")).toContainText("ui-2x.png");
  await page.getByTestId("export-dialog").getByRole("button", { name: "Export" }).click();
  await expect(page.getByTestId("export-dialog")).toHaveCount(0);
  await expect(page.getByTestId("status-text")).toHaveText(/ui-2x\.png/);
});

test("layer rename, hide, lock, and reorder", async ({ page }) => {
  const seeded = addNodes(createEmptyDocument("Layers"), [
    { type: "rect", name: "Back", x: 20, y: 20, width: 40, height: 30, fill: "#E03131" },
    { type: "rect", name: "Front", x: 40, y: 40, width: 40, height: 30, fill: "#1971C2" },
  ]);
  const [back, front] = seeded.nodes;
  const file = await saveDoc(seeded.document, "layers.design.json");
  await page.goto(`/?file=${encodeURIComponent(file)}`);
  await expect(page.getByTestId(`layer-name-${front.id}`)).toHaveValue("Front");

  await page.getByTestId(`layer-name-${front.id}`).fill("Renamed");
  await page.getByTestId(`layer-hide-${back.id}`).click();
  await page.getByTestId(`layer-lock-${front.id}`).click();
  await page.getByTestId(`layer-down-${front.id}`).click();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByTestId("status-text")).toHaveText(/Saved/, { timeout: 10_000 });

  const saved = await loadDoc(file);
  const children = saved.pages[0].frames[0].children;
  expect(children.map((node) => node.name)).toEqual(["Renamed", "Back"]);
  expect(children[0].locked).toBe(true);
  expect(children[1].visible).toBe(false);
  await expect(page.locator(`[data-node-id="${back.id}"]`)).toHaveCount(0);
});

test("zoom and pan update the canvas transform", async ({ page }) => {
  const file = await saveDoc(createEmptyDocument("View"), "zoom.design.json");
  await page.goto(`/?file=${encodeURIComponent(file)}`);
  await expect(page.getByTestId("zoom-label")).toHaveText("100%");
  const world = page.getByTestId("world");
  const before = await world.evaluate((el) => (el as HTMLElement).style.transform);

  await page.getByTestId("canvas-viewport").evaluate((el) => {
    el.dispatchEvent(new WheelEvent("wheel", { deltaY: -120, ctrlKey: true, bubbles: true, cancelable: true }));
  });
  await expect(page.getByTestId("zoom-label")).not.toHaveText("100%");

  await page.keyboard.down(" ");
  await page.mouse.move(400, 300);
  await page.mouse.down();
  await page.mouse.move(460, 340);
  await page.mouse.up();
  await page.keyboard.up(" ");
  const after = await world.evaluate((el) => (el as HTMLElement).style.transform);
  expect(after).not.toBe(before);
  expect(after).toMatch(/translate\(/);
});

test("UI group and ungroup, and moving a grouped child keeps the group origin", async ({ page }) => {
  const seeded = addNodes(createEmptyDocument("Group"), [
    { type: "rect", name: "Alpha", x: 30, y: 30, width: 40, height: 30, fill: "#E03131" },
    { type: "rect", name: "Beta", x: 90, y: 30, width: 40, height: 30, fill: "#1971C2" },
  ]);
  const [first, second] = seeded.nodes;
  const file = await saveDoc(seeded.document, "group.design.json");
  await page.goto(`/?file=${encodeURIComponent(file)}`);
  await page.locator(`[data-node-id="${first.id}"]`).click();
  await page.locator(`[data-node-id="${second.id}"]`).click({ modifiers: ["Shift"] });
  await page.getByRole("button", { name: "Group", exact: true }).click();
  await expect(page.locator("[data-testid^='layer-group_']")).toHaveCount(1);

  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByTestId("status-text")).toHaveText(/Saved/, { timeout: 10_000 });
  const afterGroup = await loadDoc(file);
  const group = afterGroup.pages[0].frames[0].children[0];
  expect(group.type).toBe("group");
  if (group.type !== "group") throw new Error("expected group");
  const child = group.children[0];
  const groupX = group.x;

  await page.getByTestId(`layer-name-${child.id}`).click();
  const node = page.locator(`[data-testid="frame-surface"] [data-node-id="${child.id}"]`);
  const handleBox = await node.boundingBox();
  if (!handleBox) throw new Error("grouped child box missing");
  await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(handleBox.x + handleBox.width / 2 + 24, handleBox.y + handleBox.height / 2 + 10);
  await page.mouse.up();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByTestId("status-text")).toHaveText(/Saved/, { timeout: 10_000 });
  const afterMove = await loadDoc(file);
  const movedGroup = afterMove.pages[0].frames[0].children[0];
  expect(movedGroup.type).toBe("group");
  if (movedGroup.type !== "group") throw new Error("expected group");
  expect(movedGroup.x).toBe(groupX);
  expect(movedGroup.children[0].x).toBeGreaterThan(child.x);

  await page.getByTestId(`layer-name-${movedGroup.id}`).click();
  await page.getByRole("button", { name: "Ungroup", exact: true }).click();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByTestId("status-text")).toHaveText(/Saved/, { timeout: 10_000 });
  const afterUngroup = await loadDoc(file);
  expect(afterUngroup.pages[0].frames[0].children.every((node) => node.type !== "group")).toBe(true);
});

test("selecting a second frame is used for export", async ({ page }) => {
  let doc = createEmptyDocument("Frames");
  const first = addNodes(doc, [{ type: "rect", name: "First", x: 10, y: 10, width: 30, height: 20, fill: "#E03131" }]);
  doc = first.document;
  const framed = addFrame(doc, "Frame 2");
  doc = framed.document;
  doc = addNodes(doc, [{ type: "ellipse", name: "Second", x: 20, y: 20, width: 40, height: 40, fill: "#1971C2" }], framed.frame.id).document;
  const file = await saveDoc(doc, "frames.design.json");
  await page.goto(`/?file=${encodeURIComponent(file)}`);
  await expect(page.getByTestId("frame-switcher")).toContainText("1/2");
  await page.getByTestId("frame-switcher").click();
  await expect(page.getByTestId(`frame-tab-${framed.frame.id}`)).toBeVisible();
  await page.getByTestId(`frame-tab-${framed.frame.id}`).click();
  await expect(page.getByTestId("frame-name")).toHaveValue("Frame 2");
  await expect(page.getByTestId("frame-list")).toBeHidden();
  await expect(page.getByTestId("frame-switcher")).toContainText("Frame 2");
  await expect(page.getByTestId(`layer-name-${doc.pages[0].frames[1].children[0].id}`)).toHaveValue("Second");

  const svgOut = path.join(path.dirname(file), "frame2.svg");
  await page.route("**/api/export/dialog", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ saveFile: true, folder: true }) }),
  );
  await page.route("**/api/export/choose-file", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ status: "ok", handle: "e2e-file", displayPath: svgOut }),
    }),
  );
  await page.route("**/api/export/svg", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ outPath: svgOut }) }),
  );
  const previewBodies: string[] = [];
  page.on("request", (req) => {
    if (req.url().includes("/api/export/preview")) previewBodies.push(req.postData() ?? "");
  });
  await page.getByTestId("export-button").click();
  await page.getByTestId("export-kind").selectOption("svg");
  await expect(page.getByTestId("export-preview-image")).toBeVisible({ timeout: 10_000 });
  expect(previewBodies.some((body) => body.includes(framed.frame.id))).toBe(true);
  await page.getByTestId("export-choose").click();
  await expect(page.getByTestId("export-location")).toContainText("frame2.svg");
  await page.getByTestId("export-dialog").getByRole("button", { name: "Export" }).click();
  await expect(page.getByTestId("export-dialog")).toHaveCount(0);
  await expect(page.getByTestId("status-text")).toHaveText(/frame2\.svg/);
});

test("image node can be added with a file picker", async ({ page }) => {
  const file = await saveDoc(createEmptyDocument("Image"), "image.design.json");
  await page.goto(`/?file=${encodeURIComponent(file)}`);
  await expect(page.getByTestId("frame-surface")).toBeVisible();
  await page.getByRole("button", { name: "Image" }).click();
  await page.locator('input[type="file"]').setInputFiles({
    name: "dot.png",
    mimeType: "image/png",
    buffer: Buffer.from(TINY_RED_PNG.split(",")[1], "base64"),
  });
  await expect(page.locator("[data-testid^='layer-image_']")).toHaveCount(1);
});

test("frame switcher: keyboard, outside click, rename, and delete", async ({ page }) => {
  let doc = createEmptyDocument("Switcher");
  const framed = addFrame(doc, "Frame 2");
  doc = framed.document;
  const third = addFrame(doc, "Frame 3");
  doc = third.document;
  const file = await saveDoc(doc, "switcher.design.json");
  const firstId = doc.pages[0].frames[0].id;
  await page.goto(`/?file=${encodeURIComponent(file)}`);
  const switcher = page.getByTestId("frame-switcher");
  const menu = page.getByTestId("frame-list");
  await expect(switcher).toContainText("1/3");

  // ArrowDown opens the menu on the current frame; arrows move and wrap; tool shortcuts stay off.
  await switcher.focus();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByTestId(`frame-tab-${firstId}`)).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(page.getByTestId(`frame-tab-${third.frame.id}`)).toBeFocused();
  await page.keyboard.press("r");
  await expect(page.getByTestId("tool-select")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Enter");
  await expect(menu).toBeHidden();
  await expect(switcher).toContainText("Frame 3");
  await expect(switcher).toContainText("3/3");
  await expect(switcher).toBeFocused();

  // Escape and an outside click both close the menu.
  await switcher.click();
  await expect(menu).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await switcher.click();
  await expect(menu).toBeVisible();
  await page.getByRole("heading", { name: "Frames" }).click();
  await expect(menu).toBeHidden();

  // Tabbing past the last item closes the menu; options are the listbox's only children.
  await switcher.click();
  await expect(menu.getByRole("option")).toHaveCount(3);
  await expect(menu.getByRole("option", { selected: true })).toContainText("Frame 3");
  await page.getByTestId(`delete-frame-${third.frame.id}`).focus();
  await page.keyboard.press("Tab");
  await expect(menu).toBeHidden();

  // Double-click renames the current frame without leaving the menu open.
  await switcher.dblclick();
  await expect(menu).toBeHidden();
  const input = page.getByTestId(`frame-tab-name-${third.frame.id}`);
  await input.fill("Renamed");
  await input.press("Enter");
  await expect(switcher).toContainText("Renamed");
  await expect(page.getByRole("button", { name: "Switch frame: Renamed (3/3)" })).toBeVisible();

  // Deleting from the menu closes it and removes the frame.
  await switcher.click();
  await page.getByTestId(`delete-frame-${framed.frame.id}`).click();
  await expect(menu).toBeHidden();
  await expect(switcher).toContainText("/2");
  await switcher.click();
  await expect(page.locator(".frame-tab")).toHaveCount(2);
  await expect(page.getByTestId(`frame-tab-${framed.frame.id}`)).toHaveCount(0);
});
