import { expect, test, type Locator, type Page } from "@playwright/test";
import path from "node:path";
import { addNodes, createEmptyDocument } from "../src/core/document.js";
import { saveDocumentFile } from "../src/core/io.js";
import type { AddNodeInput } from "../src/core/types.js";
import { tempDir } from "../tests/helpers.js";

const A: AddNodeInput = { type: "rect", name: "A", x: 100, y: 100, width: 120, height: 80, fill: "#E03131" };
const B: AddNodeInput = { type: "rect", name: "B", x: 400, y: 300, width: 80, height: 60, fill: "#1971C2" };

async function openWith(page: Page, inputs: AddNodeInput[]): Promise<string[]> {
  const { document, nodes } = addNodes(createEmptyDocument("Small"), inputs);
  const file = path.join(await tempDir("ld-e2e-small-"), "small.design.json");
  await saveDocumentFile(file, document);
  await page.goto(`/?file=${encodeURIComponent(file)}`);
  await expect(page.getByTestId("frame-surface")).toBeVisible();
  return nodes.map((node) => node.id);
}

async function center(locator: Locator): Promise<{ x: number; y: number }> {
  const box = await locator.boundingBox();
  if (!box) throw new Error("no bounding box");
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

const handle = (page: Page, id: string, name: string) => page.locator(`[data-handle='${name}'][data-node-id='${id}']`);
const shape = (page: Page, id: string) => page.locator(`.frame-surface [data-node-id='${id}']`);
const selectedLayers = (page: Page) => page.locator(".layer.selected");
const zoomLabel = (page: Page) => page.getByTestId("zoom-label");

async function selectLayer(page: Page, id: string): Promise<void> {
  await page.getByTestId(`layer-${id}`).locator(".layer-type").click();
}

test("resizing a rotated rect keeps the opposite corner in place", async ({ page }) => {
  const [id] = await openWith(page, [{ ...A, rotation: 71 }]);
  await selectLayer(page, id);
  const fixed = await center(handle(page, id, "nw"));
  const grab = await center(handle(page, id, "se"));
  await page.mouse.move(grab.x, grab.y);
  await page.mouse.down();
  await page.mouse.move(grab.x + 30, grab.y + 50, { steps: 6 });
  await page.mouse.up();
  await expect(page.getByTestId("prop-w")).not.toHaveValue("120");
  const after = await center(handle(page, id, "nw"));
  expect(Math.abs(after.x - fixed.x)).toBeLessThan(1);
  expect(Math.abs(after.y - fixed.y)).toBeLessThan(1);
});

test("arrow keys nudge the selection by 1, Shift by 10, but not while typing", async ({ page }) => {
  const [id] = await openWith(page, [A]);
  await selectLayer(page, id);
  await page.locator("body").press("ArrowRight");
  await page.locator("body").press("Shift+ArrowDown");
  await expect(page.getByTestId("prop-x")).toHaveValue("101");
  await expect(page.getByTestId("prop-y")).toHaveValue("110");
  await page.getByTestId(`layer-name-${id}`).click();
  await page.getByTestId(`layer-name-${id}`).press("ArrowLeft");
  await expect(page.getByTestId("prop-x")).toHaveValue("101");
  await page.getByTestId("undo-button").click();
  await expect(page.getByTestId("prop-y")).toHaveValue("100");
});

test("select all, Escape, and Shift+click to add or remove", async ({ page }) => {
  const [a, b] = await openWith(page, [A, B]);
  await page.locator("body").press("ControlOrMeta+a");
  await expect(selectedLayers(page)).toHaveCount(2);
  await page.locator("body").press("Escape");
  await expect(selectedLayers(page)).toHaveCount(0);
  await expect(page.getByTestId("frame-name")).toBeVisible();

  // Canvas: Shift+click a selected shape takes it out.
  await shape(page, a).click();
  await shape(page, b).click({ modifiers: ["Shift"] });
  await expect(selectedLayers(page)).toHaveCount(2);
  await shape(page, a).click({ modifiers: ["Shift"] });
  await expect(selectedLayers(page)).toHaveCount(1);
  await expect(page.getByTestId(`layer-${b}`)).toHaveClass(/selected/);

  // Layers: Shift+click on the name selects the range from the clicked row.
  await page.getByTestId(`layer-name-${a}`).click();
  await page.getByTestId(`layer-name-${b}`).click({ modifiers: ["Shift"] });
  await expect(selectedLayers(page)).toHaveCount(2);
});

test("zoom shortcuts: Cmd+= / Cmd+- / Shift+1 fits / Shift+0 is 100%", async ({ page }) => {
  await openWith(page, [A]);
  const body = page.locator("body");
  await expect(zoomLabel(page)).toHaveText("100%");
  await body.press("ControlOrMeta+Equal");
  await expect(zoomLabel(page)).not.toHaveText("100%");
  await body.press("ControlOrMeta+Minus");
  await expect(zoomLabel(page)).toHaveText("100%");
  await body.press("ControlOrMeta+Minus");
  await expect(zoomLabel(page)).not.toHaveText("100%");
  await body.press("Shift+Digit0");
  await expect(zoomLabel(page)).toHaveText("100%");

  await body.press("Shift+Digit1");
  const viewport = (await page.getByTestId("canvas-viewport").boundingBox())!;
  await expect
    .poll(async () => {
      const frame = (await page.getByTestId("frame-surface").boundingBox())!;
      return (
        frame.x >= viewport.x &&
        frame.y >= viewport.y &&
        frame.x + frame.width <= viewport.x + viewport.width &&
        frame.y + frame.height <= viewport.y + viewport.height &&
        // Fills one side, less the margin.
        Math.max(frame.width / viewport.width, frame.height / viewport.height) > 0.8
      );
    })
    .toBe(true);
});

test("a small pinch step zooms a little", async ({ page }) => {
  await openWith(page, [A]);
  const viewport = await center(page.getByTestId("canvas-viewport"));
  await page.mouse.move(viewport.x, viewport.y);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -4);
  await page.keyboard.up("Control");
  await expect(zoomLabel(page)).toHaveText("104%");
});

test("Cmd/Ctrl+Y redoes", async ({ page }) => {
  const [id] = await openWith(page, [A]);
  await selectLayer(page, id);
  await page.locator("body").press("ArrowRight");
  await expect(page.getByTestId("prop-x")).toHaveValue("101");
  await page.locator("body").press("ControlOrMeta+z");
  await expect(page.getByTestId("prop-x")).toHaveValue("100");
  await page.locator("body").press("ControlOrMeta+y");
  await expect(page.getByTestId("prop-x")).toHaveValue("101");
});

/** Native dialogs as on macOS and Windows (CI Linux has no zenity). */
async function withSaveDialog(page: Page): Promise<void> {
  await page.route("**/api/export/dialog", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ saveFile: true, folder: true }) }),
  );
}

test("export dialog shows Export without scrolling at 1280x800", async ({ page }) => {
  await withSaveDialog(page);
  await openWith(page, [A]);
  await page.getByTestId("export-button").click();
  await expect(page.getByTestId("export-dialog")).toBeVisible();
  // Measure after the previews have loaded and taken their height.
  await expect(page.getByTestId("export-preview-image")).toBeVisible();
  await expect(page.getByTestId("export-review-image")).toBeVisible();
  const button = (await page.getByTestId("export-confirm").boundingBox())!;
  const choose = (await page.getByTestId("export-choose").boundingBox())!;
  expect(button.y + button.height).toBeLessThanOrEqual(800);
  expect(choose.y + choose.height).toBeLessThanOrEqual(800);
});

test("sidebar export says it is waiting for the save dialog", async ({ page }) => {
  await withSaveDialog(page);
  await openWith(page, [A]);
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/export/choose-file", async (route) => {
    await held;
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ status: "cancel" }) });
  });
  await page.getByTestId("export-toggle").click();
  await expect(page.getByTestId("export-sidebar-export")).toBeEnabled();
  await page.getByTestId("export-sidebar-export").click();
  await expect(page.getByTestId("export-sidebar-status")).toHaveText("Choosing where to save…");
  release();
  await expect(page.getByTestId("export-sidebar-status")).toHaveCount(0);
});

test("handles keep their size on a scaled node", async ({ page }) => {
  const [scaled, plain] = await openWith(page, [{ ...A, scaleX: 2, scaleY: 2 }, B]);
  const sizes = async (id: string) => {
    await selectLayer(page, id);
    const corner = (await handle(page, id, "se").boundingBox())!;
    const rotate = (await handle(page, id, "rotate").boundingBox())!;
    return [corner.width, corner.height, rotate.width];
  };
  const expected = await sizes(plain);
  const actual = await sizes(scaled);
  actual.forEach((value, index) => expect(value).toBeCloseTo(expected[index], 1));
});
