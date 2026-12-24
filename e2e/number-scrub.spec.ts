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
  // Headless Chromium grants the lock on some systems and then reports movementX that does not match the mouse
  // moves Playwright sends, so the clientX path is tested with the lock refused; the pointer lock tests stub it.
  await stubPointerLock(page, "reject");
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

type LockMode = "grant" | "late" | "reject" | "throw";

/**
 * Stands in for the browser's pointer lock, which headless Chromium does not give: a granted lock comes a moment
 * later with a pointerlockchange, as in a real browser. `lose()` takes it away as the browser's Escape would.
 */
async function stubPointerLock(page: Page, mode: LockMode) {
  await page.evaluate((lockMode) => {
    const state = { element: null as Element | null, asked: 0, exits: 0, grant: () => {} };
    const change = () => document.dispatchEvent(new Event("pointerlockchange"));
    Object.defineProperty(Document.prototype, "pointerLockElement", { configurable: true, get: () => state.element });
    Element.prototype.requestPointerLock = function (this: Element) {
      state.asked += 1;
      if (lockMode === "throw") throw new DOMException("refused", "NotSupportedError");
      if (lockMode === "reject") return Promise.reject(new DOMException("refused", "NotAllowedError"));
      const grant = () => {
        state.element = this;
        change();
      };
      if (lockMode === "late") state.grant = grant;
      else setTimeout(grant);
      return Promise.resolve();
    };
    Document.prototype.exitPointerLock = function () {
      state.exits += 1;
      state.element = null;
      setTimeout(change);
    };
    Object.assign(window, {
      __lock: {
        get locked() {
          return state.element !== null;
        },
        get asked() {
          return state.asked;
        },
        get exits() {
          return state.exits;
        },
        lose() {
          state.element = null;
          change();
        },
        grant() {
          state.grant();
        },
      },
    });
  }, mode);
}

type LockProbe = { locked: boolean; asked: number; exits: number; lose(): void; grant(): void };
const lockState = (page: Page) =>
  page.evaluate(() => {
    const lock = (window as unknown as { __lock: LockProbe }).__lock;
    return { locked: lock.locked, asked: lock.asked, exits: lock.exits };
  });

/** A pointermove under the lock: the cursor stays where it is and only movementX says how far the mouse went. */
async function lockedMove(input: Locator, movementX: number) {
  await input.evaluate((el: HTMLInputElement, dx) => {
    const label = el.labels![0]!;
    const r = label.getBoundingClientRect();
    label.dispatchEvent(
      new PointerEvent("pointermove", { pointerId: 1, bubbles: true, clientX: r.x + 1, clientY: r.y + 1, movementX: dx, buttons: 1 }),
    );
  }, movementX);
}

/** Presses on the label and moves just past the threshold, so the drag starts and asks for the lock. */
async function startLockedScrub(page: Page, input: Locator) {
  const { x, y } = await labelPoint(input);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 5, y);
  await expect.poll(async () => (await lockState(page)).locked).toBe(true);
}

test.describe("pointer lock", () => {
  test("under the lock the value follows movementX past the window edge, once, and the lock ends on release", async ({ page }) => {
    const { file } = await openWith(page, [BOX]);
    await stubPointerLock(page, "grant");
    const x = page.getByTestId("prop-x");
    await startLockedScrub(page, x);
    // 5 px before the lock came, by clientX.
    await expect(x).toHaveValue("45");
    for (const dx of [10, 10, 10]) await lockedMove(x, dx);
    await expect(x).toHaveValue("75");
    await lockedMove(x, -5);
    await expect(x).toHaveValue("70");
    await lockedMove(x, 3);
    await expect(x).toHaveValue("73");
    await page.mouse.up();
    expect(await lockState(page)).toEqual({ locked: false, asked: 1, exits: 1 });
    await expect(x).toHaveValue("73");
    await expect(x).not.toBeFocused();
    await page.locator("body").press("ControlOrMeta+s");
    await expect(page.getByTestId("status-text")).toHaveText("Saved");
    expect(JSON.parse(await readFile(file, "utf8")).pages[0].frames[0].children[0].x).toBe(73);
    await undoButton(page).click();
    await expect(x).toHaveValue("40");
    await expect(undoButton(page)).toBeDisabled();
  });

  test("Escape under the lock puts the value back and lets the lock go", async ({ page }) => {
    await openWith(page, [BOX]);
    await stubPointerLock(page, "grant");
    const x = page.getByTestId("prop-x");
    await startLockedScrub(page, x);
    await lockedMove(x, 20);
    await expect(x).toHaveValue("65");
    await page.keyboard.press("Escape");
    await expect(x).toHaveValue("40");
    expect(await lockState(page)).toMatchObject({ locked: false, exits: 1 });
    await lockedMove(x, 20);
    await page.mouse.up();
    await expect(x).toHaveValue("40");
    await expect(undoButton(page)).toBeDisabled();
    await expect(x).not.toBeFocused();
  });

  test("losing the lock mid-drag (the browser's Escape) puts the value back; the next drag works", async ({ page }) => {
    await openWith(page, [BOX]);
    await stubPointerLock(page, "grant");
    const x = page.getByTestId("prop-x");
    await startLockedScrub(page, x);
    await lockedMove(x, 20);
    await expect(x).toHaveValue("65");
    await page.evaluate(() => (window as unknown as { __lock: LockProbe }).__lock.lose());
    await expect(x).toHaveValue("40");
    await lockedMove(x, 20);
    await page.mouse.up();
    await expect(x).toHaveValue("40");
    await expect(undoButton(page)).toBeDisabled();
    // Nothing is left half-done: a new drag takes the lock again and commits.
    await startLockedScrub(page, x);
    await lockedMove(x, 10);
    await page.mouse.up();
    await expect(x).toHaveValue("55");
    expect(await lockState(page)).toMatchObject({ locked: false, asked: 2 });
    await undoButton(page).click();
    await expect(x).toHaveValue("40");
    await expect(undoButton(page)).toBeDisabled();
  });

  test("a lock that comes after a quick release is let go at once", async ({ page }) => {
    await openWith(page, [BOX]);
    await stubPointerLock(page, "late");
    const x = page.getByTestId("prop-x");
    await scrub(page, x, 20);
    await expect(x).toHaveValue("60");
    expect(await lockState(page)).toEqual({ locked: false, asked: 1, exits: 0 });
    await page.evaluate(() => (window as unknown as { __lock: LockProbe }).__lock.grant());
    await expect.poll(() => lockState(page)).toEqual({ locked: false, asked: 1, exits: 1 });
    await expect(x).toHaveValue("60");
    await undoButton(page).click();
    await expect(x).toHaveValue("40");
    await expect(undoButton(page)).toBeDisabled();
  });

  for (const mode of ["reject", "throw"] as const) {
    test(`a refused lock (${mode}) leaves the drag on clientX`, async ({ page }) => {
      await openWith(page, [BOX]);
      await stubPointerLock(page, mode);
      const x = page.getByTestId("prop-x");
      await scrub(page, x, 30);
      await expect(x).toHaveValue("70");
      expect(await lockState(page)).toEqual({ locked: false, asked: 1, exits: 0 });
      await expect(page.getByTestId("error-text")).toHaveCount(0);
      await undoButton(page).click();
      await expect(x).toHaveValue("40");
      await expect(undoButton(page)).toBeDisabled();
    });
  }
});

test("frame size and adjustment slider preview without adding intermediate undo steps", async ({ page }) => {
  const { ids: [id] } = await openWith(page, [BOX]);
  const slider = page.getByTestId("prop-adjust-brightness");
  await slider.scrollIntoViewIfNeeded();
  const r = (await slider.boundingBox())!;
  await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2);
  await page.mouse.down();
  await page.mouse.move(r.x + r.width * 0.8, r.y + r.height / 2, { steps: 10 });
  await expect(page.locator(".frame-surface filter")).toHaveCount(1);
  await expect(undoButton(page)).toBeDisabled();
  await page.mouse.up();
  await undoButton(page).click();
  await expect(page.locator(".frame-surface filter")).toHaveCount(0);
  await page.keyboard.press("Escape");
  const shape = page.locator(`.frame-surface [data-node-id="${id}"]`);
  const element = await shape.elementHandle();
  const width = page.getByTestId("frame-width");
  const before = Number(await width.inputValue());
  await scrub(page, width, 30, { release: false });
  await expect(width).toHaveValue(String(before + 30));
  await expect(page.locator(".frame-surface > svg")).toHaveAttribute("width", String(before + 30));
  expect(await element!.evaluate(el => el.isConnected)).toBe(true);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(width).toHaveValue(String(before));
  await expect(undoButton(page)).toBeDisabled();
});

test("a cancelled adjustment cannot commit on release and a color choice commits once", async ({ page }) => {
  await openWith(page, [BOX]);
  const slider = page.getByTestId("prop-adjust-brightness");
  await slider.scrollIntoViewIfNeeded();
  const r = (await slider.boundingBox())!;
  await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2);
  await page.mouse.down();
  await page.mouse.move(r.x + r.width * 0.7, r.y + r.height / 2, { steps: 6 });
  await expect(page.locator(".frame-surface filter")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await page.mouse.move(r.x + r.width * 0.9, r.y + r.height / 2);
  await page.mouse.up();
  await expect(slider).toHaveValue("0");
  await expect(undoButton(page)).toBeDisabled();
  const fill = page.getByTestId("prop-fill");
  const picker = fill.locator("..").locator('input[type="color"]');
  await picker.evaluate((el: HTMLInputElement) => {
    for (const value of ["#222222", "#444444"]) {
      el.value = value;
      el.dispatchEvent(new Event("input", { bubbles: true }));
    }
  });
  await expect(undoButton(page)).toBeDisabled();
  await picker.dispatchEvent("change");
  await expect(fill).toHaveValue("#444444");
  await undoButton(page).click();
  await expect(fill).toHaveValue("#E03131");
  await expect(undoButton(page)).toBeDisabled();
});
