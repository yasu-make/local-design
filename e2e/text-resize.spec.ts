import { expect, test, type Locator, type Page } from "@playwright/test";
import path from "node:path";
import { addNodes, createEmptyDocument } from "../src/core/document.js";
import { saveDocumentFile } from "../src/core/io.js";
import type { AddNodeInput } from "../src/core/types.js";
import { tempDir } from "../tests/helpers.js";

async function openWith(page: Page, inputs: AddNodeInput[]): Promise<string[]> {
  const { document, nodes } = addNodes(createEmptyDocument("Text resize"), inputs);
  const file = path.join(await tempDir("ld-e2e-text-resize-"), "text-resize.design.json");
  await saveDocumentFile(file, document);
  await page.goto(`/?file=${encodeURIComponent(file)}`);
  await expect(page.getByTestId("frame-surface")).toBeVisible();
  return nodes.map((node) => node.id);
}

const TEXT: AddNodeInput = { type: "text", content: "Scale me", x: 220, y: 200, fontSize: 32, letterSpacing: 2 };
const BOX: AddNodeInput = { type: "rect", name: "Box", x: 40, y: 400, width: 80, height: 60, fill: "#1971C2" };

async function center(locator: Locator): Promise<{ x: number; y: number }> {
  const box = await locator.boundingBox();
  if (!box) throw new Error("no bounding box");
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }): Promise<void> {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await page.mouse.up();
}

const handle = (page: Page, id: string, name: string) => page.locator(`[data-handle='${name}'][data-node-id='${id}']`);
const svgText = (page: Page, id: string) => page.locator(`.frame-surface [data-node-id='${id}'] text`);

async function fontSize(page: Page, id: string): Promise<number> {
  return Number(await svgText(page, id).getAttribute("font-size"));
}

const OPPOSITE = { se: "nw", nw: "se", ne: "sw", sw: "ne" } as const;

for (const rotation of [0, 35, 120]) {
  test(`corner handles scale text with the opposite corner fixed (${rotation}°)`, async ({ page }) => {
    const [id] = await openWith(page, [{ ...TEXT, rotation }]);
    await page.getByTestId(`layer-${id}`).click();
    for (const [corner, factor] of [["se", 1.5], ["nw", 0.5], ["ne", 1.25]] as const) {
      const before = await fontSize(page, id);
      const grab = await center(handle(page, id, corner));
      const fixed = await center(handle(page, id, OPPOSITE[corner]));
      const inkBefore = await svgText(page, id).boundingBox();
      // Move the handle along the box diagonal so the scale is exact.
      const to = { x: fixed.x + (grab.x - fixed.x) * factor, y: fixed.y + (grab.y - fixed.y) * factor };
      await drag(page, grab, to);
      await expect.poll(() => fontSize(page, id)).toBeCloseTo(before * factor, 0);
      const fixedAfter = await center(handle(page, id, OPPOSITE[corner]));
      expect(Math.abs(fixedAfter.x - fixed.x)).toBeLessThan(1);
      expect(Math.abs(fixedAfter.y - fixed.y)).toBeLessThan(1);
      // The drawn glyphs scale with the box.
      const inkAfter = await svgText(page, id).boundingBox();
      expect(inkAfter!.width / inkBefore!.width).toBeCloseTo(factor, 1);
      expect(inkAfter!.height / inkBefore!.height).toBeCloseTo(factor, 1);
    }
    await expect(page.getByTestId("prop-font-size")).toHaveValue("30");
    await expect(page.getByTestId("prop-letter-spacing")).toHaveValue(String(Math.round(2 * 30 / 32 * 100) / 100));
    if (rotation === 0) {
      // The glyphs stay inside the selection box.
      const ink = await svgText(page, id).boundingBox();
      const nw = await center(handle(page, id, "nw"));
      const se = await center(handle(page, id, "se"));
      expect(ink!.x).toBeGreaterThanOrEqual(nw.x - 1);
      expect(ink!.y).toBeGreaterThanOrEqual(nw.y - 1);
      expect(ink!.x + ink!.width).toBeLessThanOrEqual(se.x + 1);
      expect(ink!.y + ink!.height).toBeLessThanOrEqual(se.y + 1);
    }
    for (let i = 0; i < 3; i += 1) await page.getByTestId("undo-button").click();
    await expect.poll(() => fontSize(page, id)).toBe(32);
    await expect(page.getByTestId("undo-button")).toBeDisabled();
  });
}

test("text has corner handles only and read-only W/H", async ({ page }) => {
  const [id, boxId] = await openWith(page, [TEXT, BOX]);
  await page.getByTestId(`layer-${id}`).click();
  for (const name of ["nw", "ne", "se", "sw"]) await expect(handle(page, id, name)).toHaveCount(1);
  for (const name of ["n", "e", "s", "w"]) await expect(handle(page, id, name)).toHaveCount(0);
  for (const field of ["prop-w", "prop-h"]) {
    const input = page.getByTestId(field);
    await expect(input).toHaveAttribute("readonly", "");
    const shown = await input.inputValue();
    await input.press("ArrowUp");
    await input.pressSequentially("9");
    await input.press("Enter");
    await expect(input).toHaveValue(shown);
  }
  await expect(page.getByTestId("undo-button")).toBeDisabled();
  // Other nodes keep editable W/H and edge handles.
  await page.getByTestId(`layer-${boxId}`).click();
  await expect(page.getByTestId("prop-w")).not.toHaveAttribute("readonly");
  await expect(handle(page, boxId, "e")).toHaveCount(1);
});

test("size field: clear and retype commits once, bad drafts go back", async ({ page }) => {
  const [id] = await openWith(page, [TEXT]);
  await page.getByTestId(`layer-${id}`).click();
  const size = page.getByTestId("prop-font-size");
  await size.click();
  await size.press("End");
  await size.press("Backspace");
  await size.press("Backspace");
  await expect(size).toHaveValue("");
  expect(await fontSize(page, id)).toBe(32);
  await size.pressSequentially("48");
  expect(await fontSize(page, id)).toBe(32);
  await size.press("Enter");
  await expect.poll(() => fontSize(page, id)).toBe(48);
  await page.getByTestId("undo-button").click();
  await expect.poll(() => fontSize(page, id)).toBe(32);
  await expect(size).toHaveValue("32");
  await expect(page.getByTestId("undo-button")).toBeDisabled();

  // Empty, zero and out-of-range drafts are not committed.
  for (const bad of ["", "0", "5000"]) {
    await size.fill(bad);
    await size.press("Tab");
    await expect(size).toHaveValue("32");
  }
  await expect(page.getByTestId("undo-button")).toBeDisabled();

  // Arrow keys step and commit each press.
  await size.focus();
  await size.press("ArrowUp");
  await size.press("ArrowUp");
  await expect.poll(() => fontSize(page, id)).toBe(34);
  await page.getByTestId("undo-button").click();
  await expect.poll(() => fontSize(page, id)).toBe(33);
});

test("a typed draft commits to the node it was typed for", async ({ page }) => {
  const [id, boxId] = await openWith(page, [TEXT, BOX]);
  await page.getByTestId(`layer-${id}`).click();
  await page.getByTestId("prop-x").fill("150");
  // Selecting another node blurs the field; the draft belongs to the text.
  await page.getByTestId(`layer-${boxId}`).locator(".layer-type").click();
  await expect(page.getByTestId("prop-x")).toHaveValue("40");
  await page.getByTestId(`layer-${id}`).locator(".layer-type").click();
  await expect(page.getByTestId("prop-x")).toHaveValue("150");
});

async function frameClick(page: Page, x: number, y: number): Promise<void> {
  const frame = await page.getByTestId("frame-surface").boundingBox();
  await page.mouse.click(frame!.x + x, frame!.y + y);
}

async function createAndType(page: Page, value: string): Promise<string> {
  await page.getByTestId("tool-text").click();
  await frameClick(page, 300, 100);
  const editor = page.getByTestId("text-editor");
  await expect(editor).toBeFocused();
  await page.keyboard.type(value);
  // Typing replaces the default "Text".
  await expect(editor).toHaveValue(value);
  const id = await page.locator(".layer.selected").getAttribute("data-testid");
  return id!.replace(/^layer-/, "");
}

test("typed text commits on empty canvas click, another node, and Escape", async ({ page }) => {
  const [, boxId] = await openWith(page, [TEXT, BOX]);
  const ends: Array<[string, (page: Page) => Promise<void>]> = [
    ["empty canvas", (p) => frameClick(p, 700, 560)],
    ["another node", (p) => p.locator(`.frame-surface [data-node-id='${boxId}']`).click()],
    ["Escape", (p) => p.keyboard.press("Escape")],
  ];
  for (const [label, end] of ends) {
    const value = `Typed ${label}`;
    const id = await createAndType(page, value);
    await end(page);
    await expect(page.getByTestId("text-editor"), label).toHaveCount(0);
    await expect(svgText(page, id), label).toHaveText(value);
    // Selecting it again shows the normal selection, not a stale editor.
    await page.getByTestId(`layer-${id}`).locator(".layer-type").click();
    await expect(page.getByTestId("text-editor"), label).toHaveCount(0);
  }
  // One undo removes the last typed content, the next removes the node.
  await page.getByTestId("undo-button").click();
  await expect(page.locator(".frame-surface text").filter({ hasText: "Typed Escape" })).toHaveCount(0);
});

test("editing hides the SVG text and lines the editor up with it", async ({ page }, testInfo) => {
  const [id] = await openWith(page, [
    { ...TEXT, content: "HHHHH\nHH", fontWeight: 900, textAlign: "center", lineHeight: 1.5, rotation: 15 },
  ]);
  await page.getByTestId(`layer-${id}`).click();
  const ink = await svgText(page, id).boundingBox();
  // The middle H's crossbar: text is hit on its glyphs only.
  const firstLine = await svgText(page, id).locator("tspan").first().boundingBox();
  await page.mouse.dblclick(firstLine!.x + firstLine!.width / 2, firstLine!.y + firstLine!.height / 2);
  const editor = page.getByTestId("text-editor");
  await expect(editor).toBeFocused();
  await expect(page.locator(`.frame-surface [data-node-id='${id}']`)).toHaveCSS("visibility", "hidden");
  // Both lines fit (no clipped second line) and the editor sits over the drawn text.
  const box = await editor.boundingBox();
  expect(await editor.evaluate((el) => el.scrollHeight <= el.clientHeight + 1)).toBe(true);
  const middle = (b: { x: number; y: number; width: number; height: number }) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
  expect(Math.abs(middle(box!).x - middle(ink!).x)).toBeLessThan(12);
  expect(Math.abs(middle(box!).y - middle(ink!).y)).toBeLessThan(12);
  await page.screenshot({ path: testInfo.outputPath("editing.png") });
  await page.keyboard.press("Escape");
  await expect(page.locator(`.frame-surface [data-node-id='${id}']`)).toHaveCSS("visibility", "visible");
});

test("clicking a node or a handle without moving adds no undo step", async ({ page }) => {
  const [id, boxId] = await openWith(page, [TEXT, BOX]);
  await page.locator(`.frame-surface [data-node-id='${boxId}']`).click();
  await expect(page.getByTestId("undo-button")).toBeDisabled();
  await page.getByTestId(`layer-${id}`).click();
  await handle(page, id, "se").click();
  await handle(page, id, "nw").click();
  await expect(page.getByTestId("undo-button")).toBeDisabled();
  // A real drag still records one step.
  const from = await center(page.locator(`.frame-surface [data-node-id='${boxId}']`));
  await drag(page, from, { x: from.x + 20, y: from.y });
  await expect(page.getByTestId("undo-button")).toBeEnabled();
});

test("a drag ends where the pointer is released, even when pointermoves were merged", async ({ page }) => {
  const [id] = await openWith(page, [TEXT]);
  await page.getByTestId(`layer-${id}`).click();
  const grab = await center(handle(page, id, "se"));
  const fixed = await center(handle(page, id, "nw"));
  // Down, the first of eight steps, then up at the end, in one task: React renders nothing before pointerup,
  // and the browser merged the other moves away (as CI's headless Chromium did).
  await handle(page, id, "se").evaluate(
    (el, { grab, fixed }) => {
      const send = (type: string, x: number, y: number, target: Element) =>
        target.dispatchEvent(
          new PointerEvent(type, { bubbles: true, clientX: x, clientY: y, pointerId: 1, pointerType: "mouse", isPrimary: true, buttons: type === "pointerup" ? 0 : 1 }),
        );
      send("pointerdown", grab.x, grab.y, el);
      const viewport = document.querySelector("[data-testid='canvas-viewport']")!;
      send("pointermove", fixed.x + (grab.x - fixed.x) * (1 + 1 / 8), fixed.y + (grab.y - fixed.y) * (1 + 1 / 8), viewport);
      send("pointerup", fixed.x + (grab.x - fixed.x) * 2, fixed.y + (grab.y - fixed.y) * 2, viewport);
    },
    { grab, fixed },
  );
  await expect.poll(() => fontSize(page, id)).toBeCloseTo(64, 0);
  await page.getByTestId("undo-button").click();
  await expect.poll(() => fontSize(page, id)).toBe(32);
});
