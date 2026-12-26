import { expect, test, type Locator, type Page } from "@playwright/test";
import { copyFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { addNodes, createEmptyDocument, findNode, groupNodes } from "../src/core/document.js";
import { loadDocumentFile, saveDocumentFile } from "../src/core/io.js";
import type { AddNodeInput, DesignDocument } from "../src/core/types.js";
import { runCli, tempDir } from "../tests/helpers.js";

const rect = (name: string, x: number, fill: string): AddNodeInput => ({
  type: "rect",
  name,
  x,
  y: 100,
  width: 160,
  height: 120,
  fill,
});

async function openDoc(page: Page, document: DesignDocument, name = "panels.design.json"): Promise<string> {
  const file = path.join(await tempDir("ld-e2e-panels-"), name);
  await saveDocumentFile(file, document);
  await page.goto(`/?file=${encodeURIComponent(file)}`);
  await expect(page.getByTestId("frame-surface")).toBeVisible();
  return file;
}

async function center(locator: Locator): Promise<{ x: number; y: number }> {
  const box = await locator.boundingBox();
  if (!box) throw new Error("no bounding box");
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

const layerName = (page: Page, value: string) => page.locator(`[data-testid="layer-panel"] input[value="${value}"]`);

/** Make the editor dirty without letting autosave run: Enter commits the frame name and keeps the focus. */
async function editFrameNameAndHold(page: Page): Promise<void> {
  await page.getByTestId("frame-name").click();
  await page.getByTestId("frame-name").press("End");
  await page.keyboard.type(" mine");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("status-text")).toHaveText("Unsaved");
}

test.describe("U-6 conflict choices", () => {
  test("Keep mine overwrites the file and clears the conflict; Cmd+S is held back", async ({ page }) => {
    const seed = addNodes(createEmptyDocument("Conflict"), [rect("Original", 20, "#888888")]);
    const file = await openDoc(page, seed.document);
    await editFrameNameAndHold(page);

    await runCli(["update-node", file, seed.nodes[0].id, "--name", "External rect"]);
    await expect(page.getByTestId("conflict-keep")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId("conflict-reload")).toBeVisible();

    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.locator("body").press("ControlOrMeta+s");
    await expect(page.getByTestId("error-text")).toContainText("Keep mine");
    expect(findNode(await loadDocumentFile(file), seed.nodes[0].id)?.name).toBe("External rect");

    await page.getByTestId("conflict-keep").click();
    await expect(page.getByTestId("conflict-keep")).toHaveCount(0);
    await expect(page.getByTestId("error-text")).toHaveCount(0);
    await expect(page.getByTestId("status-text")).toHaveText("Saved");
    const disk = await loadDocumentFile(file);
    expect(findNode(disk, seed.nodes[0].id)?.name).toBe("Original");
    expect(disk.pages[0].frames[0].name).toMatch(/ mine$/);

    // Editing goes on as usual afterwards.
    await page.getByTestId(`layer-${seed.nodes[0].id}`).locator(".layer-type").click();
    await page.locator("body").press("ArrowRight");
    await expect.poll(async () => findNode(await loadDocumentFile(file), seed.nodes[0].id)?.x, { timeout: 10_000 }).toBe(21);
  });

  test("Reload loads the file on disk and drops the unsaved change", async ({ page }) => {
    const seed = addNodes(createEmptyDocument("Conflict"), [rect("Original", 20, "#888888")]);
    const file = await openDoc(page, seed.document);
    await editFrameNameAndHold(page);
    await runCli(["update-node", file, seed.nodes[0].id, "--name", "External rect"]);
    await expect(page.getByTestId("conflict-reload")).toBeVisible({ timeout: 10_000 });

    await page.getByTestId("conflict-reload").click();
    await expect(layerName(page, "External rect")).toBeVisible();
    await expect(page.getByTestId("frame-name")).not.toHaveValue(/ mine$/);
    await expect(page.getByTestId("conflict-keep")).toHaveCount(0);
    expect((await loadDocumentFile(file)).pages[0].frames[0].name).not.toMatch(/ mine$/);
  });

  test("opening keeps conflicts, closing asks first", async ({ page }) => {
    const seed = addNodes(createEmptyDocument("Conflict"), [rect("Original", 20, "#888888")]);
    const file = await openDoc(page, seed.document);
    let opens = 0;
    await page.route("**/api/document/open", (route) => {
      opens += 1;
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ status: "cancel" }) });
    });
    await editFrameNameAndHold(page);
    await runCli(["update-node", file, seed.nodes[0].id, "--name", "External rect"]);
    await expect(page.getByTestId("conflict-keep")).toBeVisible({ timeout: 10_000 });

    await page.getByTestId("open-button").click();
    await expect.poll(() => opens).toBe(1);
    const messages: string[] = [];
    page.once("dialog", (dialog) => {
      messages.push(dialog.message());
      void dialog.dismiss();
    });
    await page.keyboard.press("Control+w");
    await expect.poll(() => messages.length).toBe(1);
    expect(opens).toBe(1);
    await expect(page.getByTestId("conflict-keep")).toBeVisible();

    page.once("dialog", (dialog) => void dialog.accept());
    await page.keyboard.press("Control+w");
    await expect(page.getByTestId("quick-blank")).toBeVisible();
  });
});

test("U-7 an external change is one undo step and keeps the history", async ({ page }) => {
  const seed = addNodes(createEmptyDocument("History"), [rect("Original", 20, "#888888")]);
  const id = seed.nodes[0].id;
  const file = await openDoc(page, seed.document);

  // An edit of our own, saved, before the file changes outside.
  await page.getByTestId(`layer-${id}`).locator(".layer-type").click();
  await page.locator("body").press("ArrowRight");
  await expect.poll(async () => findNode(await loadDocumentFile(file), id)?.x, { timeout: 10_000 }).toBe(21);

  await runCli(["update-node", file, id, "--name", "External rect"]);
  await expect(layerName(page, "External rect")).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId("status-text")).toHaveText("Reloaded from disk");
  await expect(page.getByTestId("undo-button")).toBeEnabled();

  await page.getByTestId("undo-button").click();
  await expect(layerName(page, "Original")).toBeVisible();
  // Undoing it is an edit like any other, so it is saved.
  await expect.poll(async () => findNode(await loadDocumentFile(file), id)?.name, { timeout: 10_000 }).toBe("Original");

  await page.getByTestId("redo-button").click();
  await expect(layerName(page, "External rect")).toBeVisible();

  await page.getByTestId("undo-button").click();
  await page.getByTestId("undo-button").click();
  await expect(page.getByTestId("prop-x")).toHaveValue("20");
  await expect(layerName(page, "Original")).toBeVisible();
});

test.describe("U-15 layer drag", () => {
  const order = (page: Page) =>
    page.locator("[data-testid='layer-panel'] .layer").evaluateAll((rows) => rows.map((row) => row.getAttribute("data-testid")));
  const canvasOrder = (page: Page) =>
    page
      .locator(".frame-surface [data-node-id]")
      .evaluateAll((nodes) => [...new Set(nodes.map((node) => node.getAttribute("data-node-id")))]);

  async function dragRow(
    page: Page,
    fromId: string,
    toId: string,
    where: "above" | "below",
    finish = true,
    grip = ".layer-type",
  ) {
    const from = await center(page.getByTestId(`layer-${fromId}`).locator(grip));
    const target = await page.getByTestId(`layer-${toId}`).boundingBox();
    if (!target) throw new Error("no target row");
    const y = where === "above" ? target.y + 3 : target.y + target.height - 3;
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x, from.y + 6, { steps: 2 });
    await page.mouse.move(target.x + 60, y, { steps: 6 });
    if (finish) await page.mouse.up();
  }

  test("dragging a row reorders it, changes the stacking and undoes in one step", async ({ page }) => {
    const seed = addNodes(createEmptyDocument("Layers"), [
      rect("A", 100, "#E03131"),
      rect("B", 160, "#2F9E44"),
      rect("C", 220, "#1971C2"),
    ]);
    const [a, b, c] = seed.nodes.map((node) => node.id);
    const file = await openDoc(page, seed.document);
    expect(await order(page)).toEqual([`layer-${c}`, `layer-${b}`, `layer-${a}`]);

    await dragRow(page, a, c, "above", false);
    await expect(page.getByTestId("layer-drop-indicator")).toHaveCount(1);
    await page.mouse.up();
    await expect(page.getByTestId("layer-drop-indicator")).toHaveCount(0);
    expect(await order(page)).toEqual([`layer-${a}`, `layer-${c}`, `layer-${b}`]);
    expect(await canvasOrder(page)).toEqual([b, c, a]);
    await expect
      .poll(async () => (await loadDocumentFile(file)).pages[0].frames[0].children.map((node) => node.id), { timeout: 10_000 })
      .toEqual([b, c, a]);

    await page.getByTestId("undo-button").click();
    expect(await order(page)).toEqual([`layer-${c}`, `layer-${b}`, `layer-${a}`]);
    expect(await canvasOrder(page)).toEqual([a, b, c]);
    await page.getByTestId("redo-button").click();
    expect(await order(page)).toEqual([`layer-${a}`, `layer-${c}`, `layer-${b}`]);

    // Below a row: C goes behind B. Pressing on the name works too, without leaving it in rename.
    await dragRow(page, c, b, "below", true, "input");
    expect(await order(page)).toEqual([`layer-${a}`, `layer-${b}`, `layer-${c}`]);
    await expect(page.getByTestId(`layer-name-${c}`)).not.toBeFocused();
    expect(await page.evaluate(() => window.getSelection()?.toString() ?? "")).toBe("");
  });

  test("a locked row, another parent, Escape and pointercancel leave the order alone", async ({ page }) => {
    const base = addNodes(createEmptyDocument("Layers"), [
      rect("A", 100, "#E03131"),
      rect("B", 160, "#2F9E44"),
      { ...rect("C", 220, "#1971C2"), locked: true },
      rect("D", 300, "#F08C00"),
    ]);
    const [a, b, c, d] = base.nodes.map((node) => node.id);
    const { document, group } = groupNodes(base.document, [d]);
    await openDoc(page, document);
    const before = await order(page);
    expect(before).toEqual([`layer-${group.id}`, `layer-${d}`, `layer-${c}`, `layer-${b}`, `layer-${a}`]);
    await page.getByTestId(`layer-${a}`).locator(".layer-type").click();

    await dragRow(page, a, c, "above", false);
    await expect(page.getByTestId("layer-drop-indicator")).toHaveCount(0);
    await page.mouse.up();
    expect(await order(page)).toEqual(before);

    await dragRow(page, a, d, "above");
    expect(await order(page)).toEqual(before);

    await dragRow(page, a, b, "above", false);
    await expect(page.getByTestId("layer-drop-indicator")).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("layer-drop-indicator")).toHaveCount(0);
    await page.mouse.up();
    expect(await order(page)).toEqual(before);
    await expect(page.getByTestId(`layer-${a}`)).toHaveClass(/selected/);

    await dragRow(page, a, b, "above", false);
    await page.getByTestId(`layer-${a}`).dispatchEvent("pointercancel", { pointerId: 1 });
    await expect(page.getByTestId("layer-drop-indicator")).toHaveCount(0);
    await page.mouse.up();
    expect(await order(page)).toEqual(before);
    await expect(page.getByTestId("undo-button")).toBeDisabled();
  });
});

test.describe("U-18 zoom UI", () => {
  async function wheel(page: Page, init: { deltaX?: number; deltaY: number; altKey?: boolean }) {
    const box = (await page.getByTestId("canvas-viewport").boundingBox())!;
    await page.getByTestId("canvas-viewport").evaluate(
      (el, args) => {
        el.dispatchEvent(
          new WheelEvent("wheel", { ...args.init, clientX: args.x, clientY: args.y, bubbles: true, cancelable: true }),
        );
      },
      { init, x: box.x + box.width / 2, y: box.y + box.height / 2 },
    );
  }

  test("the toolbar shows the zoom and its buttons and menu change it", async ({ page }) => {
    const seed = addNodes(createEmptyDocument("Zoom"), [{ ...rect("A", 100, "#E03131"), width: 100, height: 100 }]);
    await openDoc(page, seed.document);
    const label = page.getByTestId("zoom-label");
    await expect(label).toHaveText("100%");
    await page.getByTestId("zoom-in").click();
    await expect(label).toHaveText("125%");
    await page.getByTestId("zoom-out").click();
    await page.getByTestId("zoom-out").click();
    await expect(label).toHaveText("80%");

    await label.click();
    await page.getByTestId("zoom-menu-fit").click();
    await expect(page.getByTestId("zoom-menu")).toHaveCount(0);
    const fitted = await label.textContent();
    await page.locator("body").press("Shift+Digit0");
    await page.locator("body").press("Shift+Digit1");
    await expect(label).toHaveText(fitted!);

    await label.click();
    await page.getByTestId("zoom-menu-100").click();
    await expect(label).toHaveText("100%");

    // Keyboard: the menu opens on Enter and closes on Escape.
    await label.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("zoom-menu")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("zoom-menu")).toHaveCount(0);

    // Escape closes the menu only: the selection stays.
    await page.getByTestId(`layer-${seed.nodes[0].id}`).locator(".layer-type").click();
    await label.click();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("zoom-menu")).toHaveCount(0);
    await expect(page.getByTestId(`layer-${seed.nodes[0].id}`)).toHaveClass(/selected/);

    // Shift+2 zooms to the selection: the 100px square fills most of the canvas.
    await page.locator("body").press("Shift+Digit2");
    await expect(label).not.toHaveText("100%");
    const shape = (await page.locator(`.frame-surface [data-node-id='${seed.nodes[0].id}']`).first().boundingBox())!;
    const viewport = (await page.getByTestId("canvas-viewport").boundingBox())!;
    expect(shape.height).toBeGreaterThan(viewport.height * 0.6);
    expect(Math.abs(shape.x + shape.width / 2 - (viewport.x + viewport.width / 2))).toBeLessThan(2);
  });

  test("Shift+2 fits a multi-selection that includes a rotated node", async ({ page }) => {
    const seed = addNodes(createEmptyDocument("Zoom"), [
      { ...rect("A", 100, "#E03131"), width: 60, height: 60, rotation: 45 },
      { ...rect("B", 300, "#1971C2"), y: 200, width: 60, height: 60 },
    ]);
    const [a, b] = seed.nodes.map((node) => node.id);
    await openDoc(page, seed.document);
    await page.getByTestId(`layer-${a}`).locator(".layer-type").click();
    await page.getByTestId(`layer-${b}`).locator(".layer-type").click({ modifiers: ["Shift"] });
    await page.locator("body").press("Shift+Digit2");
    await expect(page.getByTestId("zoom-label")).not.toHaveText("100%");
    const viewport = (await page.getByTestId("canvas-viewport").boundingBox())!;
    for (const id of [a, b]) {
      const box = (await page.locator(`.frame-surface [data-node-id='${id}']`).first().boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(viewport.x);
      expect(box.y).toBeGreaterThanOrEqual(viewport.y);
      expect(box.x + box.width).toBeLessThanOrEqual(viewport.x + viewport.width);
      expect(box.y + box.height).toBeLessThanOrEqual(viewport.y + viewport.height);
    }
    // The fit uses the rotated square's corners: its left corner sits at the 40px margin.
    const rotated = (await page.locator(`.frame-surface [data-node-id='${a}']`).first().boundingBox())!;
    expect(Math.abs(rotated.x - viewport.x - 40)).toBeLessThan(2);
  });

  test("Alt+wheel zooms and a plain wheel pans", async ({ page }) => {
    await openDoc(page, createEmptyDocument("Zoom"));
    const label = page.getByTestId("zoom-label");
    const frame = page.getByTestId("frame-surface");
    await wheel(page, { deltaY: -100, altKey: true });
    await expect(label).not.toHaveText("100%");
    const zoomed = await label.textContent();

    const before = (await frame.boundingBox())!;
    await wheel(page, { deltaX: 30, deltaY: 40 });
    await expect(label).toHaveText(zoomed!);
    const after = (await frame.boundingBox())!;
    expect(after.x).toBeCloseTo(before.x - 30, 0);
    expect(after.y).toBeCloseTo(before.y - 40, 0);
  });
});

test("U-23 Export folds away and the text settings fit an 800px window", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const seed = addNodes(createEmptyDocument("Panel"), [
    { type: "text", name: "Title", x: 40, y: 40, width: 200, height: 40, content: "Hello" },
  ]);
  await openDoc(page, seed.document);
  const toggle = page.getByTestId("export-toggle");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByTestId("export-sidebar-export")).toHaveCount(0);

  await page.getByTestId(`layer-${seed.nodes[0].id}`).locator(".layer-type").click();
  await expect(page.getByTestId("prop-font")).toBeInViewport({ ratio: 1 });
  await expect(page.getByTestId("prop-font-size")).toBeInViewport({ ratio: 1 });
  expect(await page.getByTestId("property-panel").evaluate((el) => el.scrollTop)).toBe(0);

  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByTestId("export-sidebar-export")).toBeVisible();
  // The whole panel scrolls, so the open section can be reached below the properties.
  await page.getByTestId("export-sidebar-export").scrollIntoViewIfNeeded();
  await expect(page.getByTestId("export-sidebar-export")).toBeInViewport();

  await toggle.focus();
  await page.keyboard.press("Enter");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await page.keyboard.press("Space");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
});

test("U-26 the font field suggests bundled, document and used fonts and still takes any name", async ({ page }) => {
  const dir = await tempDir("ld-e2e-font-options-");
  await mkdir(path.join(dir, "fonts"), { recursive: true });
  await copyFile(
    path.join(process.cwd(), "tests/fixtures/fonts/bangers/Bangers-Regular.ttf"),
    path.join(dir, "fonts/Bangers-Regular.ttf"),
  );
  const seed = addNodes(createEmptyDocument("Fonts"), [
    { type: "text", name: "Title", x: 40, y: 40, width: 200, height: 40, content: "Hello" },
    { type: "text", name: "Used", x: 40, y: 120, width: 200, height: 40, content: "Used", fontFamily: "Used Family Sans" },
  ]);
  const file = path.join(dir, "fonts.design.json");
  await saveDocumentFile(file, seed.document);
  await page.goto(`/?file=${encodeURIComponent(file)}`);
  await expect(page.getByTestId("frame-surface")).toBeVisible();
  const id = seed.nodes[0].id;
  await page.getByTestId(`layer-${id}`).locator(".layer-type").click();

  const field = page.getByTestId("prop-font");
  const listId = await field.getAttribute("list");
  expect(listId).toBeTruthy();
  const options = page.locator(`datalist[id="${listId}"] option`);
  await expect.poll(() => options.evaluateAll((els) => els.map((el) => (el as HTMLOptionElement).value))).toEqual(
    expect.arrayContaining(["Inter", "Bangers", "Used Family Sans"]),
  );

  // Picking from the list: Chrome sets the value and sends a plain input event; it applies without Enter.
  await field.click();
  await field.evaluate((el) => {
    const input = el as HTMLInputElement;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "Bangers");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await expect(page.getByTestId("status-text")).toHaveText("Unsaved");
  await expect(page.getByTestId("undo-button")).toBeEnabled();
  await field.blur();
  await expect.poll(async () => (findNode(await loadDocumentFile(file), id) as { fontFamily: string }).fontFamily, {
    timeout: 10_000,
  }).toBe("Bangers");

  await field.fill("Anything Goes");
  await field.press("Enter");
  await field.blur();
  await expect.poll(async () => (findNode(await loadDocumentFile(file), id) as { fontFamily: string }).fontFamily, {
    timeout: 10_000,
  }).toBe("Anything Goes");
});
