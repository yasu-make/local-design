import { expect, test, type Locator, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { addNodes, createEmptyDocument } from "../src/core/document.js";
import { saveDocumentFile } from "../src/core/io.js";
import type { AddNodeInput } from "../src/core/types.js";
import { tempDir } from "../tests/helpers.js";

const BOX: AddNodeInput = { type: "rect", name: "Box", x: 40, y: 40, width: 80, height: 50, fill: "#E03131" };

async function openWith(page: Page, inputs: AddNodeInput[]): Promise<{ file: string; ids: string[] }> {
  page.on("pageerror", (error) => {
    throw error;
  });
  const { document, nodes } = addNodes(createEmptyDocument("Scrub"), inputs);
  const file = path.join(await tempDir("ld-e2e-scrub-"), "scrub.design.json");
  await saveDocumentFile(file, document);
  await page.goto(`/?file=${encodeURIComponent(file)}`);
  await expect(page.getByTestId("frame-surface")).toBeVisible();
  await page.getByTestId(`layer-${nodes[0]!.id}`).locator(".layer-type").click();
  return { file, ids: nodes.map((node) => node.id) };
}

/** The visible label of a number field: its `for` label, or the caption inside the label that wraps it. */
async function labelPoint(input: Locator): Promise<{ x: number; y: number }> {
  await input.scrollIntoViewIfNeeded();
  return input.evaluate((el: HTMLInputElement) => {
    const label = el.labels?.[0];
    if (!label) throw new Error("no label");
    const target = label.contains(el) ? (label.querySelector("span") ?? label) : label;
    const r = target.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  });
}

/** Presses on the label and moves dx pixels in small steps; releases unless told not to. */
async function scrub(page: Page, input: Locator, dx: number, { release = true, keys = [] as string[] } = {}) {
  const { x, y } = await labelPoint(input);
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (const key of keys) await page.keyboard.down(key);
  const steps = Math.max(1, Math.ceil(Math.abs(dx) / 5));
  await page.mouse.move(x + dx, y, { steps });
  if (!release) return;
  await page.mouse.up();
  for (const key of keys) await page.keyboard.up(key);
}

/** The cursor shown over a field's label. */
async function cursorAt(page: Page, input: Locator): Promise<string> {
  const { x, y } = await labelPoint(input);
  return page.evaluate(([px, py]) => getComputedStyle(document.elementFromPoint(px!, py!)!).cursor, [x, y]);
}

const undoButton = (page: Page) => page.getByTestId("undo-button");
const nodeBox = (page: Page, id: string) => page.locator(`.frame-surface [data-node-id='${id}']`).first().boundingBox();

test("number labels show the resize cursor; read-only fields do not", async ({ page }) => {
  await openWith(page, [BOX]);
  for (const testId of ["prop-x", "prop-rotation", "prop-opacity", "prop-radius"]) {
    expect(await cursorAt(page, page.getByTestId(testId)), testId).toBe("ew-resize");
  }
  // The input itself keeps its own cursor.
  expect(await page.getByTestId("prop-x").evaluate((el) => getComputedStyle(el).cursor)).not.toBe("ew-resize");
});

test("text W and H are not scrubbable", async ({ page }) => {
  await openWith(page, [{ type: "text", content: "Hi", fontSize: 32, fill: "#000000", x: 40, y: 40 }]);
  for (const testId of ["prop-w", "prop-h"]) {
    const input = page.getByTestId(testId);
    expect(await cursorAt(page, input), testId).not.toBe("ew-resize");
    const before = await input.inputValue();
    await scrub(page, input, 40);
    await expect(input).toHaveValue(before);
  }
  await expect(undoButton(page)).toBeDisabled();
});

test("dragging the X label moves the node live, commits once, undoes once and saves", async ({ page }) => {
  const { file, ids: [id] } = await openWith(page, [BOX]);
  const x = page.getByTestId("prop-x");
  const before = (await nodeBox(page, id!))!;
  await scrub(page, x, 50, { release: false });
  // Live preview without history.
  await expect(x).toHaveValue("90");
  const during = (await nodeBox(page, id!))!;
  expect(during.x - before.x).toBeCloseTo(50 * (before.width / 80), 0);
  await expect(undoButton(page)).toBeDisabled();
  expect(await page.evaluate(() => getComputedStyle(document.body).userSelect)).toBe("none");
  await page.mouse.up();
  await expect(x).toHaveValue("90");
  await expect(undoButton(page)).toBeEnabled();
  // Saved as one edit.
  await page.locator("body").press("ControlOrMeta+s");
  await expect(page.getByTestId("status-text")).toHaveText("Saved");
  expect(JSON.parse(await readFile(file, "utf8")).pages[0].frames[0].children[0].x).toBe(90);
  await undoButton(page).click();
  await expect(x).toHaveValue("40");
  await expect(undoButton(page)).toBeDisabled();
  await page.getByTestId("redo-button").click();
  await expect(x).toHaveValue("90");
});

test("Shift moves ×10 and Alt ×0.1", async ({ page }) => {
  await openWith(page, [BOX]);
  const x = page.getByTestId("prop-x");
  await scrub(page, x, 5, { keys: ["Shift"] });
  await expect(x).toHaveValue("90");
  await scrub(page, x, 50, { keys: ["Alt"] });
  await expect(x).toHaveValue("95");
  await scrub(page, x, 23, { keys: ["Alt"] });
  await expect(x).toHaveValue("97.3");
});

test("a press without movement adds no history and focuses the input", async ({ page }) => {
  await openWith(page, [BOX]);
  const x = page.getByTestId("prop-x");
  await scrub(page, x, 2);
  await expect(x).toHaveValue("40");
  await expect(undoButton(page)).toBeDisabled();
  await expect(x).toBeFocused();
  // A label click still focuses, and the keyboard still works.
  await page.getByTestId("prop-y").click();
  const { x: lx, y: ly } = await labelPoint(x);
  await page.mouse.click(lx, ly);
  await expect(x).toBeFocused();
  await x.press("ArrowUp");
  await expect(x).toHaveValue("41");
  // Dragging out and back to the start adds nothing.
  const y = page.getByTestId("prop-y");
  await scrub(page, y, 20, { release: false });
  await scrub(page, y, 0);
  await expect(y).toHaveValue("40");
  await undoButton(page).click();
  await expect(x).toHaveValue("40");
  await expect(undoButton(page)).toBeDisabled();
});

test("a drag does not focus the input", async ({ page }) => {
  await openWith(page, [BOX]);
  const x = page.getByTestId("prop-x");
  await scrub(page, x, 30);
  await expect(x).toHaveValue("70");
  await expect(x).not.toBeFocused();
});

test("Escape and pointercancel put the value back without history", async ({ page }) => {
  const { ids: [id] } = await openWith(page, [BOX]);
  const x = page.getByTestId("prop-x");
  const before = (await nodeBox(page, id!))!;
  await scrub(page, x, 30, { release: false });
  await expect(x).toHaveValue("70");
  await page.keyboard.press("Escape");
  await expect(x).toHaveValue("40");
  await page.mouse.move(before.x + 300, before.y, { steps: 3 });
  await page.mouse.up();
  await expect(x).toHaveValue("40");
  expect((await nodeBox(page, id!))!.x).toBeCloseTo(before.x, 0);
  await expect(undoButton(page)).toBeDisabled();
  // Escape ends the drag only: the selection stays.
  await expect(x).toBeVisible();

  await scrub(page, x, 30, { release: false });
  await expect(x).toHaveValue("70");
  await x.evaluate((el: HTMLInputElement) =>
    el.labels![0]!.dispatchEvent(new PointerEvent("pointercancel", { pointerId: 1, bubbles: true })),
  );
  await expect(x).toHaveValue("40");
  await page.mouse.up();
  await expect(undoButton(page)).toBeDisabled();
  await expect(page.getByTestId("status-text")).not.toHaveText("Unsaved");
});

test("values stay in range: opacity 0–100, radius ≥ 0", async ({ page }) => {
  const { file } = await openWith(page, [{ ...BOX, opacity: 0.5, cornerRadius: 4 }]);
  const opacity = page.getByTestId("prop-opacity");
  // Shown in percent, kept as 0–1.
  await expect(opacity).toHaveValue("50");
  await scrub(page, opacity, 80);
  await expect(opacity).toHaveValue("100");
  await scrub(page, opacity, -150);
  await expect(opacity).toHaveValue("0");
  await scrub(page, opacity, 25);
  await expect(opacity).toHaveValue("25");
  const radius = page.getByTestId("prop-radius");
  await scrub(page, radius, -40);
  await expect(radius).toHaveValue("0");
  await expect(page.getByTestId("error-text")).toHaveCount(0);
  await page.locator("body").press("ControlOrMeta+s");
  await expect(page.getByTestId("status-text")).toHaveText("Saved");
  const saved = JSON.parse(await readFile(file, "utf8")).pages[0].frames[0].children[0];
  expect(saved.opacity).toBe(0.25);
  expect(saved.cornerRadius).toBe(0);
});

test("typing a percent keeps the stored opacity as 0–1", async ({ page }) => {
  const { file } = await openWith(page, [BOX]);
  const opacity = page.getByTestId("prop-opacity");
  await expect(opacity).toHaveValue("100");
  await opacity.fill("50");
  await opacity.press("Enter");
  await expect(opacity).toHaveValue("50");
  await opacity.press("ArrowDown");
  await expect(opacity).toHaveValue("49");
  await opacity.fill("150");
  await opacity.press("Enter");
  await expect(page.getByTestId("error-text")).toContainText("0");
  await expect(page.getByTestId("error-text")).toContainText("100");
  await expect(opacity).toHaveValue("49");
  await page.getByTestId("save-button").click();
  await expect(page.getByTestId("status-text")).toHaveText("Saved");
  expect(JSON.parse(await readFile(file, "utf8")).pages[0].frames[0].children[0].opacity).toBe(0.49);
});

test("scrub works on a rotated shape, a text size and an effect", async ({ page }) => {
  const { file, ids } = await openWith(page, [
    { ...BOX, rotation: 30 },
    { type: "text", content: "Hi", fontSize: 32, fill: "#000000", x: 40, y: 140 },
    { ...BOX, name: "Shadow", y: 220, effects: [{ type: "dropShadow", x: 2, y: 4, blur: 6, color: "#000000", opacity: 0.5 }] },
  ]);
  const rotation = page.getByTestId("prop-rotation");
  await scrub(page, rotation, 15);
  await expect(rotation).toHaveValue("45");
  const x = page.getByTestId("prop-x");
  await scrub(page, x, 10);
  await expect(x).toHaveValue("50");
  await expect(rotation).toHaveValue("45");

  await page.getByTestId(`layer-${ids[1]}`).locator(".layer-type").click();
  const size = page.getByTestId("prop-font-size");
  const textBefore = (await nodeBox(page, ids[1]!))!;
  await scrub(page, size, 16);
  await expect(size).toHaveValue("48");
  await expect.poll(async () => (await nodeBox(page, ids[1]!))!.height).toBeGreaterThan(textBefore.height);

  await page.getByTestId(`layer-${ids[2]}`).locator(".layer-type").click();
  const card = page.getByTestId("prop-effect-0");
  const blur = card.getByRole("spinbutton", { name: "Blur" });
  await scrub(page, blur, 10);
  await expect(blur).toHaveValue("16");
  const shadowOpacity = card.getByRole("spinbutton", { name: "Opacity" });
  await expect(shadowOpacity).toHaveValue("50");
  await scrub(page, shadowOpacity, -20);
  await expect(shadowOpacity).toHaveValue("30");
  await page.locator("body").press("ControlOrMeta+s");
  await expect(page.getByTestId("status-text")).toHaveText("Saved");
  const children = JSON.parse(await readFile(file, "utf8")).pages[0].frames[0].children;
  expect(children[0].rotation).toBe(45);
  expect(children[1].fontSize).toBe(48);
  expect(children[2].effects[0]).toMatchObject({ blur: 16, opacity: 0.3 });
  // Undo goes back one scrub at a time.
  await undoButton(page).click();
  await expect(shadowOpacity).toHaveValue("50");
  await undoButton(page).click();
  await expect(blur).toHaveValue("6");
});
