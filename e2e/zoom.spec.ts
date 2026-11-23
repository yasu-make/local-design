import { expect, test, type Page } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createEmptyDocument } from "../src/core/document.js";
import { saveDocumentFile } from "../src/core/io.js";

async function saveDoc(): Promise<string> {
  const dir = path.join(os.tmpdir(), `ld-e2e-${Date.now()}-${Math.random().toString(16).slice(2)}`);
  await mkdir(dir, { recursive: true });
  const file = path.join(dir, "zoom-anchor.design.json");
  await saveDocumentFile(file, createEmptyDocument("ズーム"));
  return file;
}

async function openEditor(page: Page): Promise<void> {
  const file = await saveDoc();
  await page.goto(`/?file=${encodeURIComponent(file)}`);
  await expect(page.getByTestId("frame-surface")).toBeVisible();
  await expect(page.getByTestId("zoom-label")).toHaveText("100%");
}

async function framePointUnderCursor(
  page: Page,
  clientX: number,
  clientY: number,
): Promise<{ x: number; y: number }> {
  const frame = page.getByTestId("frame-surface");
  const box = await frame.boundingBox();
  if (!box) throw new Error("frame bounding box missing");
  const size = await frame.evaluate((el) => ({
    width: (el as HTMLElement).offsetWidth,
    height: (el as HTMLElement).offsetHeight,
  }));
  return {
    x: ((clientX - box.x) / box.width) * size.width,
    y: ((clientY - box.y) / box.height) * size.height,
  };
}

async function cssErrorForDocumentPoint(
  page: Page,
  documentPoint: { x: number; y: number },
  clientX: number,
  clientY: number,
): Promise<number> {
  const frame = page.getByTestId("frame-surface");
  const box = await frame.boundingBox();
  if (!box) throw new Error("frame bounding box missing");
  const size = await frame.evaluate((el) => ({
    width: (el as HTMLElement).offsetWidth,
    height: (el as HTMLElement).offsetHeight,
  }));
  const screenX = box.x + (documentPoint.x / size.width) * box.width;
  const screenY = box.y + (documentPoint.y / size.height) * box.height;
  return Math.hypot(screenX - clientX, screenY - clientY);
}

async function ctrlWheel(page: Page, clientX: number, clientY: number, deltaY: number): Promise<void> {
  await page.getByTestId("canvas-viewport").evaluate(
    (el, args) => {
      el.dispatchEvent(
        new WheelEvent("wheel", {
          clientX: args.clientX,
          clientY: args.clientY,
          deltaY: args.deltaY,
          ctrlKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
    },
    { clientX, clientY, deltaY },
  );
}

async function zoomSteps(
  page: Page,
  clientX: number,
  clientY: number,
  deltaY: number,
  steps: number,
): Promise<void> {
  const label = page.getByTestId("zoom-label");
  for (let i = 0; i < steps; i += 1) {
    const before = await label.textContent();
    await ctrlWheel(page, clientX, clientY, deltaY);
    await expect(label).not.toHaveText(before ?? "");
  }
}

test("ctrl+wheel zooms around the pointer, including away from the frame origin", async ({ page }) => {
  await openEditor(page);
  const frame = page.getByTestId("frame-surface");
  const originBox = await frame.boundingBox();
  if (!originBox) throw new Error("frame bounding box missing");

  const targets = [
    { x: originBox.x + 36, y: originBox.y + 28 },
    { x: originBox.x + 240, y: originBox.y + 170 },
  ];

  for (const target of targets) {
    await openEditor(page);
    const start = await framePointUnderCursor(page, target.x, target.y);
    await zoomSteps(page, target.x, target.y, -120, 4);
    expect(await cssErrorForDocumentPoint(page, start, target.x, target.y)).toBeLessThanOrEqual(1);
    const afterZoomIn = await framePointUnderCursor(page, target.x, target.y);
    expect(Math.abs(afterZoomIn.x - start.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(afterZoomIn.y - start.y)).toBeLessThanOrEqual(1);

    await zoomSteps(page, target.x, target.y, 120, 6);
    expect(await cssErrorForDocumentPoint(page, start, target.x, target.y)).toBeLessThanOrEqual(1);
    const afterZoomOut = await framePointUnderCursor(page, target.x, target.y);
    expect(Math.abs(afterZoomOut.x - start.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(afterZoomOut.y - start.y)).toBeLessThanOrEqual(1);
  }
});

test("zoom clamps at 0.1 and 8 without drifting", async ({ page }) => {
  await openEditor(page);
  const frame = page.getByTestId("frame-surface");
  const box = await frame.boundingBox();
  if (!box) throw new Error("frame bounding box missing");
  const pointer = { x: box.x + 180, y: box.y + 110 };
  const start = await framePointUnderCursor(page, pointer.x, pointer.y);

  for (let i = 0; i < 30; i += 1) {
    await ctrlWheel(page, pointer.x, pointer.y, -120);
  }
  await expect(page.getByTestId("zoom-label")).toHaveText("800%");
  expect(await cssErrorForDocumentPoint(page, start, pointer.x, pointer.y)).toBeLessThanOrEqual(1);

  const world = page.getByTestId("world");
  const transformAtMax = await world.evaluate((el) => (el as HTMLElement).style.transform);
  const boxAtMax = await frame.boundingBox();
  for (let i = 0; i < 5; i += 1) {
    await ctrlWheel(page, pointer.x, pointer.y, -120);
  }
  await expect(page.getByTestId("zoom-label")).toHaveText("800%");
  const transformStillMax = await world.evaluate((el) => (el as HTMLElement).style.transform);
  const boxStillMax = await frame.boundingBox();
  expect(transformStillMax).toBe(transformAtMax);
  expect(boxStillMax).toEqual(boxAtMax);

  await openEditor(page);
  const resetBox = await frame.boundingBox();
  if (!resetBox) throw new Error("frame bounding box missing");
  const outPointer = { x: resetBox.x + 180, y: resetBox.y + 110 };
  const startOut = await framePointUnderCursor(page, outPointer.x, outPointer.y);
  for (let i = 0; i < 30; i += 1) {
    await ctrlWheel(page, outPointer.x, outPointer.y, 120);
  }
  await expect(page.getByTestId("zoom-label")).toHaveText("10%");
  expect(await cssErrorForDocumentPoint(page, startOut, outPointer.x, outPointer.y)).toBeLessThanOrEqual(1);

  const transformAtMin = await world.evaluate((el) => (el as HTMLElement).style.transform);
  const boxAtMin = await frame.boundingBox();
  for (let i = 0; i < 5; i += 1) {
    await ctrlWheel(page, outPointer.x, outPointer.y, 120);
  }
  await expect(page.getByTestId("zoom-label")).toHaveText("10%");
  const transformStillMin = await world.evaluate((el) => (el as HTMLElement).style.transform);
  const boxStillMin = await frame.boundingBox();
  expect(transformStillMin).toBe(transformAtMin);
  expect(boxStillMin).toEqual(boxAtMin);
});

test("ctrl+wheel over the canvas prevents browser page zoom", async ({ page }) => {
  await openEditor(page);
  const viewport = page.getByTestId("canvas-viewport");
  const box = await viewport.boundingBox();
  if (!box) throw new Error("viewport bounding box missing");
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;

  const defaultPrevented = await viewport.evaluate((el, args) => {
    const event = new WheelEvent("wheel", {
      clientX: args.x,
      clientY: args.y,
      deltaY: -120,
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    el.dispatchEvent(event);
    return event.defaultPrevented;
  }, { x, y });
  expect(defaultPrevented).toBe(true);

  const scaleBefore = await page.evaluate(() => window.visualViewport?.scale ?? 1);
  await page.mouse.move(x, y);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -240);
  await page.keyboard.up("Control");
  const scaleAfter = await page.evaluate(() => window.visualViewport?.scale ?? 1);
  expect(scaleAfter).toBe(scaleBefore);
});

test("plain wheel still pans without changing zoom", async ({ page }) => {
  await openEditor(page);
  const world = page.getByTestId("world");
  const before = await world.evaluate((el) => (el as HTMLElement).style.transform);
  await page.getByTestId("canvas-viewport").evaluate((el) => {
    el.dispatchEvent(
      new WheelEvent("wheel", {
        deltaX: 40,
        deltaY: 30,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  await expect(page.getByTestId("zoom-label")).toHaveText("100%");
  const after = await world.evaluate((el) => (el as HTMLElement).style.transform);
  expect(after).not.toBe(before);
  expect(after).toMatch(/translate\(/);
});
