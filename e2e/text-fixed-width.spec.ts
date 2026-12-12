import { expect, test, type Locator, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { addNodes, createEmptyDocument } from "../src/core/document.js";
import { saveDocumentFile } from "../src/core/io.js";
import { refreshDocumentTextMetrics } from "../src/core/text-measure.js";
import type { AddNodeInput, TextNode } from "../src/core/types.js";
import { tempDir } from "../tests/helpers.js";

// No i or j, so every line has the same shape.
const SENTENCE = "Two brown foxes run over a lazy cat and a dog";
const TEXT: AddNodeInput = { type: "text", content: SENTENCE, x: 40, y: 120, fontSize: 32 };

/** Opens a file whose text is already measured (as the server would save it) and selects the first node. */
async function openWith(page: Page, inputs: AddNodeInput[]): Promise<{ file: string; ids: string[] }> {
  page.on("pageerror", (error) => {
    throw error;
  });
  const { document, nodes } = addNodes(createEmptyDocument("Fixed width"), inputs);
  refreshDocumentTextMetrics(document);
  const file = path.join(await tempDir("ld-e2e-fixed-width-"), "fixed-width.design.json");
  await saveDocumentFile(file, document);
  await page.goto(`/?file=${encodeURIComponent(file)}`);
  await expect(page.getByTestId("frame-surface")).toBeVisible();
  await page.getByTestId(`layer-${nodes[0]!.id}`).locator(".layer-type").click();
  return { file, ids: nodes.map((node) => node.id) };
}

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
const svgText = (page: Page, id: string) => page.locator(`.frame-surface [data-node-id='${id}'] text`).first();
const undoButton = (page: Page) => page.getByTestId("undo-button");
const width = (page: Page) => page.getByTestId("prop-w");

/** Lines drawn in the editor: distinct baselines of the node's tspans. */
async function drawnLines(page: Page, id: string): Promise<number> {
  const ys = await svgText(page, id)
    .locator("tspan")
    .evaluateAll((spans) => spans.map((span) => span.getAttribute("y")));
  return new Set(ys).size;
}

async function fontSize(page: Page, id: string): Promise<number> {
  return Number(await svgText(page, id).getAttribute("font-size"));
}

async function savedText(page: Page, file: string): Promise<TextNode> {
  await expect(page.getByTestId("status-text")).toHaveText(/Saved/, { timeout: 10_000 });
  return JSON.parse(await readFile(file, "utf8")).pages[0].frames[0].children[0] as TextNode;
}

test("a side handle fixes the width and wraps; the font size stays; one undo goes back", async ({ page }) => {
  const { file, ids } = await openWith(page, [TEXT]);
  const [id] = ids;
  for (const name of ["e", "w"]) await expect(handle(page, id, name)).toHaveCount(1);
  for (const name of ["n", "s"]) await expect(handle(page, id, name)).toHaveCount(0);
  await expect(width(page)).toHaveAttribute("readonly", "");
  const autoWidth = Number(await width(page).inputValue());
  expect(await drawnLines(page, id)).toBe(1);

  // The right side is under the properties panel, so drag the left one.
  const grab = await center(handle(page, id, "w"));
  const right = await center(handle(page, id, "e"));
  await drag(page, grab, { x: grab.x + (right.x - grab.x) * 0.55, y: grab.y + 30 });
  await expect(page.getByTestId("prop-fixed-width")).toHaveAttribute("aria-pressed", "true");
  await expect(width(page)).not.toHaveAttribute("readonly");
  const fixedWidth = Number(await width(page).inputValue());
  expect(fixedWidth / autoWidth).toBeCloseTo(0.45, 1);
  expect(await fontSize(page, id)).toBe(32);
  // The other side stays put.
  expect(Math.abs((await center(handle(page, id, "e"))).x - right.x)).toBeLessThan(1);
  await expect.poll(() => drawnLines(page, id)).toBeGreaterThan(1);

  // The server wraps with resvg; the editor then draws those lines and sizes the box from them.
  const saved = await savedText(page, file);
  expect(saved.textAutoResize).toBe("fixed-width");
  expect(saved.width).toBe(fixedWidth);
  expect(saved.metrics!.lines!.join(" ")).toBe(SENTENCE);
  await expect.poll(() => drawnLines(page, id)).toBe(saved.metrics!.lines!.length);
  await expect(page.getByTestId("prop-h")).toHaveValue(String(saved.height));
  expect(saved.height).toBeCloseTo(saved.metrics!.lines!.length * 32 * 1.2, 5);

  await undoButton(page).click();
  await expect(page.getByTestId("prop-auto-width")).toHaveAttribute("aria-pressed", "true");
  await expect(width(page)).toHaveValue(String(autoWidth));
  await expect.poll(() => drawnLines(page, id)).toBe(1);
  await expect(undoButton(page)).toBeDisabled();
});

for (const rotation of [0, 30]) {
  test(`a corner scales the font size and a fixed width together (${rotation}°)`, async ({ page }) => {
    const { ids } = await openWith(page, [{ ...TEXT, rotation, textAutoResize: "fixed-width", width: 240 }]);
    const [id] = ids;
    const lines = await drawnLines(page, id);
    expect(lines).toBeGreaterThan(1);
    const grab = await center(handle(page, id, "se"));
    const fixed = await center(handle(page, id, "nw"));
    await drag(page, grab, { x: fixed.x + (grab.x - fixed.x) * 1.5, y: fixed.y + (grab.y - fixed.y) * 1.5 });
    await expect.poll(() => fontSize(page, id)).toBeCloseTo(48, 0);
    const scaled = Number(await width(page).inputValue()) / 240;
    expect(scaled).toBeCloseTo((await fontSize(page, id)) / 32, 2);
    // Same lines, bigger.
    expect(await drawnLines(page, id)).toBe(lines);
    const after = await center(handle(page, id, "nw"));
    expect(Math.abs(after.x - fixed.x)).toBeLessThan(1);
    expect(Math.abs(after.y - fixed.y)).toBeLessThan(1);
    await undoButton(page).click();
    await expect.poll(() => fontSize(page, id)).toBe(32);
    await expect(width(page)).toHaveValue("240");
    await expect(undoButton(page)).toBeDisabled();
  });
}

test("the panel switches Auto width / Fixed width; W is typed or scrubbed only when fixed", async ({ page }) => {
  const { file, ids } = await openWith(page, [TEXT]);
  const [id] = ids;
  const autoWidth = await width(page).inputValue();
  await page.getByTestId("prop-fixed-width").click();
  await expect(page.getByTestId("prop-fixed-width")).toHaveAttribute("aria-pressed", "true");
  // Fixing the width keeps it, so nothing wraps yet.
  await expect(width(page)).toHaveValue(autoWidth);
  await expect(width(page)).not.toHaveAttribute("readonly");
  expect((await savedText(page, file)).metrics!.lines).toHaveLength(1);

  await width(page).fill("200");
  await width(page).press("Enter");
  await expect.poll(() => drawnLines(page, id)).toBeGreaterThan(2);
  expect(await fontSize(page, id)).toBe(32);

  // Scrub the W label to the right: wider, fewer lines; one undo per scrub.
  const label = await width(page).evaluate((el: HTMLInputElement) => {
    const target = el.labels![0]!;
    const r = target.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  });
  const narrow = await drawnLines(page, id);
  // Headless Chromium on CI grants the pointer lock with movementX that does not follow Playwright's mouse moves:
  // refuse it, so W follows clientX (number-scrub.spec.ts covers the lock).
  await page.evaluate(() => {
    Element.prototype.requestPointerLock = () => Promise.reject(new DOMException("refused", "NotAllowedError"));
  });
  await page.mouse.move(label.x, label.y);
  await page.mouse.down();
  await page.mouse.move(label.x + 150, label.y, { steps: 30 });
  await page.mouse.up();
  await expect.poll(async () => Number(await width(page).inputValue())).toBeGreaterThan(300);
  await expect.poll(() => drawnLines(page, id)).toBeLessThan(narrow);
  await undoButton(page).click();
  await expect(width(page)).toHaveValue("200");

  await page.getByTestId("prop-auto-width").click();
  await expect(width(page)).toHaveAttribute("readonly", "");
  await expect.poll(() => drawnLines(page, id)).toBe(1);
  // Back to the width resvg measures for the glyphs.
  const saved = await savedText(page, file);
  expect(saved.textAutoResize).toBe("auto-width");
  expect(saved.metrics!.lines).toBeUndefined();
  await expect(width(page)).toHaveValue(autoWidth);
});

test("the text editor wraps at the fixed width", async ({ page }) => {
  const { ids } = await openWith(page, [{ ...TEXT, textAutoResize: "fixed-width", width: 220 }]);
  const [id] = ids;
  const lines = await drawnLines(page, id);
  const point = await center(svgText(page, id));
  await page.mouse.dblclick(point.x, point.y);
  const editor = page.getByTestId("text-editor");
  await expect(editor).toBeVisible();
  await expect(editor).toHaveAttribute("wrap", "soft");
  const style = await editor.evaluate((el: HTMLTextAreaElement) => ({
    width: el.style.width,
    height: parseFloat(el.style.height),
    whiteSpace: getComputedStyle(el).whiteSpace,
    scrollWidth: el.scrollWidth,
    clientWidth: el.clientWidth,
  }));
  expect(style.width).toBe("220px");
  expect(style.whiteSpace).toBe("pre-wrap");
  expect(style.height).toBeCloseTo(lines * 32 * 1.2, 3);
  // The browser wraps the typed text inside the box: nothing runs out to the side.
  expect(style.scrollWidth).toBeLessThanOrEqual(style.clientWidth + 1);
  await editor.press("End");
  await editor.pressSequentially(" and more words here");
  await expect.poll(async () => parseFloat(await editor.evaluate((el: HTMLTextAreaElement) => el.style.height))).toBeGreaterThan(
    lines * 32 * 1.2,
  );
  await editor.press("Escape");
  await expect(editor).toHaveCount(0);
  await undoButton(page).click();
  await expect.poll(() => drawnLines(page, id)).toBe(lines);
});
