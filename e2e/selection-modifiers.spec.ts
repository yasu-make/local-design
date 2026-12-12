import { expect, test, type Locator, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { addNodes, createEmptyDocument, findNode, groupNodes } from "../src/core/document.js";
import { saveDocumentFile } from "../src/core/io.js";
import type { AddNodeInput, DesignDocument, DesignNode, GroupNode } from "../src/core/types.js";
import { tempDir } from "../tests/helpers.js";

const rect = (name: string, x: number, y: number, extra: Partial<AddNodeInput> = {}): AddNodeInput =>
  ({ type: "rect", name, x, y, width: 60, height: 40, fill: "#E03131", ...extra }) as AddNodeInput;

async function openDoc(page: Page, document: DesignDocument): Promise<string> {
  page.on("pageerror", (error) => {
    throw error;
  });
  const file = path.join(await tempDir("ld-e2e-select-"), "select.design.json");
  await saveDocumentFile(file, document);
  await page.goto(`/?file=${encodeURIComponent(file)}`);
  await expect(page.getByTestId("frame-surface")).toBeVisible();
  return file;
}

async function openWith(page: Page, inputs: AddNodeInput[]): Promise<{ file: string; ids: string[] }> {
  const { document, nodes } = addNodes(createEmptyDocument("Select"), inputs);
  return { file: await openDoc(page, document), ids: nodes.map((node) => node.id) };
}

/** A document with group G (children A and B) and the given top-level nodes after it. */
function withGroup(extra: AddNodeInput[] = []) {
  const seeded = addNodes(createEmptyDocument("Groups"), [rect("A", 40, 40), rect("B", 140, 40), ...extra]);
  const [a, b, ...rest] = seeded.nodes;
  const { document, group } = groupNodes(seeded.document, [a!.id, b!.id]);
  return { document, group: group.id, a: a!.id, b: b!.id, rest: rest.map((node) => node.id) };
}

async function savedChildren(page: Page, file: string): Promise<DesignNode[]> {
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByTestId("status-text")).toHaveText("Saved");
  return (JSON.parse(await readFile(file, "utf8")) as DesignDocument).pages[0]!.frames[0]!.children;
}

async function savedNode(page: Page, file: string, id: string): Promise<DesignNode> {
  await savedChildren(page, file);
  const node = findNode(JSON.parse(await readFile(file, "utf8")) as DesignDocument, id);
  if (!node) throw new Error(`missing ${id}`);
  return node;
}

async function center(locator: Locator): Promise<{ x: number; y: number }> {
  const box = await locator.boundingBox();
  if (!box) throw new Error("no box");
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

const shape = (page: Page, id: string) => page.locator(`.frame-surface [data-node-id='${id}']`).first();
const handle = (page: Page, id: string, name: string) => page.locator(`[data-handle='${name}'][data-node-id='${id}']`);
const undoButton = (page: Page) => page.getByTestId("undo-button");
const num = async (page: Page, testId: string) => Number(await page.getByTestId(testId).inputValue());

/** Frame coordinates to page coordinates (zoom 1). */
async function framePoint(page: Page, x: number, y: number) {
  const box = (await page.getByTestId("frame-surface").boundingBox())!;
  return { x: box.x + x, y: box.y + y };
}

async function drag(
  page: Page,
  from: { x: number; y: number },
  to: { x: number; y: number },
  { keys = [] as string[], steps = 8 } = {},
) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (const key of keys) await page.keyboard.down(key);
  await page.mouse.move(to.x, to.y, { steps });
  await page.mouse.up();
  for (const key of keys) await page.keyboard.up(key);
}

async function expectSelected(page: Page, selected: string[], notSelected: string[] = []) {
  for (const id of selected) await expect(page.getByTestId(`layer-${id}`), id).toHaveClass(/selected/);
  for (const id of notSelected) await expect(page.getByTestId(`layer-${id}`), id).not.toHaveClass(/selected/);
}

/** Selects from the layer row (its icon), leaving no field focused. */
async function selectLayer(page: Page, id: string, additive = false) {
  await page.getByTestId(`layer-${id}`).locator(".layer-type").click(additive ? { modifiers: ["ControlOrMeta"] } : undefined);
}

test.describe("U-9 modifier keys", () => {
  for (const rotation of [0, 35]) {
    test(`Shift keeps the ratio on a corner drag (rotation ${rotation})`, async ({ page }) => {
      const { file, ids: [id] } = await openWith(page, [rect("R", 200, 200, { width: 100, height: 50, rotation })]);
      await selectLayer(page, id!);
      const se = await center(handle(page, id!, "se"));
      await drag(page, se, { x: se.x + 60, y: se.y + 5 }, { keys: ["Shift"] });
      const width = await num(page, "prop-w");
      expect(width).toBeGreaterThan(110);
      expect(width / (await num(page, "prop-h"))).toBeCloseTo(2, 2);
      // One undo step, and the file keeps the ratio.
      const saved = await savedNode(page, file, id!);
      expect(saved.width / saved.height).toBeCloseTo(2, 2);
      await undoButton(page).click();
      await expect(page.getByTestId("prop-w")).toHaveValue("100");
      await expect(undoButton(page)).toBeDisabled();
    });
  }

  test("Alt keeps the center on corner and side drags, rotated too", async ({ page }) => {
    const { ids: [id] } = await openWith(page, [rect("R", 200, 200, { width: 100, height: 50, rotation: 35 })]);
    await selectLayer(page, id!);
    const before = await center(shape(page, id!));
    const se = await center(handle(page, id!, "se"));
    await drag(page, se, { x: se.x + 30, y: se.y + 20 }, { keys: ["Alt"] });
    expect(await num(page, "prop-w")).toBeGreaterThan(100);
    let after = await center(shape(page, id!));
    expect(after.x).toBeCloseTo(before.x, 0);
    expect(after.y).toBeCloseTo(before.y, 0);

    const height = await num(page, "prop-h");
    const width = await num(page, "prop-w");
    const e = await center(handle(page, id!, "e"));
    const toward = { x: Math.cos((35 * Math.PI) / 180), y: Math.sin((35 * Math.PI) / 180) };
    await drag(page, e, { x: e.x + toward.x * 20, y: e.y + toward.y * 20 }, { keys: ["Alt"] });
    expect(await num(page, "prop-w")).toBeCloseTo(width + 40, 0);
    expect(await num(page, "prop-h")).toBeCloseTo(height, 5);
    after = await center(shape(page, id!));
    expect(after.x).toBeCloseTo(before.x, 0);
    expect(after.y).toBeCloseTo(before.y, 0);
  });

  test("Shift snaps rotation to 15°", async ({ page }) => {
    const { file, ids: [id] } = await openWith(page, [rect("R", 200, 200, { width: 100, height: 50 })]);
    await selectLayer(page, id!);
    const mid = await center(shape(page, id!));
    const knob = await center(handle(page, id!, "rotate"));
    await drag(page, knob, { x: mid.x + 100, y: mid.y - 37 }, { keys: ["Shift"] });
    await expect(page.getByTestId("prop-rotation")).toHaveValue("75");
    expect((await savedNode(page, file, id!)).rotation).toBe(75);
    // Rotating again from 75° still lands on a multiple of 15.
    const knob2 = await center(handle(page, id!, "rotate"));
    await drag(page, knob2, { x: mid.x - 20, y: mid.y + 90 }, { keys: ["Shift"] });
    expect(Math.abs((await num(page, "prop-rotation")) % 15)).toBe(0);
  });

  test("Shift locks a move to one axis, read on every move", async ({ page }) => {
    const { file, ids: [id] } = await openWith(page, [rect("R", 100, 100)]);
    await selectLayer(page, id!);
    const start = await center(shape(page, id!));
    await drag(page, start, { x: start.x + 40, y: start.y + 7 }, { keys: ["Shift"] });
    await expect(page.getByTestId("prop-x")).toHaveValue("140");
    await expect(page.getByTestId("prop-y")).toHaveValue("100");
    const moved = await savedNode(page, file, id!);
    expect([moved.x, moved.y]).toEqual([140, 100]);

    // Shift pressed and released during one drag.
    const from = await center(shape(page, id!));
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + 5, from.y + 30, { steps: 4 });
    await page.keyboard.down("Shift");
    await page.mouse.move(from.x + 10, from.y + 40, { steps: 2 });
    await expect(page.getByTestId("prop-x")).toHaveValue("140");
    await expect(page.getByTestId("prop-y")).toHaveValue("140");
    await page.keyboard.up("Shift");
    await page.mouse.move(from.x + 12, from.y + 41, { steps: 2 });
    await page.mouse.up();
    await expect(page.getByTestId("prop-x")).toHaveValue("152");
    await expect(page.getByTestId("prop-y")).toHaveValue("141");
    await undoButton(page).click();
    await expect(page.getByTestId("prop-x")).toHaveValue("140");
    await expect(page.getByTestId("prop-y")).toHaveValue("100");
  });

  test("without modifiers, resize, rotate and move work as before", async ({ page }) => {
    const { ids: [id] } = await openWith(page, [rect("R", 200, 200, { width: 100, height: 50 })]);
    await selectLayer(page, id!);
    const se = await center(handle(page, id!, "se"));
    await drag(page, se, { x: se.x + 60, y: se.y + 5 });
    await expect(page.getByTestId("prop-w")).toHaveValue("160");
    await expect(page.getByTestId("prop-h")).toHaveValue("55");
    await expect(page.getByTestId("prop-x")).toHaveValue("200");

    const mid = await center(shape(page, id!));
    const knob = await center(handle(page, id!, "rotate"));
    await drag(page, knob, { x: mid.x + 100, y: mid.y - 37 });
    const rotation = await num(page, "prop-rotation");
    expect(rotation).toBeGreaterThan(65);
    expect(rotation).toBeLessThan(75);

    await page.getByTestId("prop-rotation").fill("0");
    await page.getByTestId("prop-rotation").press("Enter");
    const from = await center(shape(page, id!));
    await drag(page, from, { x: from.x + 40, y: from.y + 7 });
    await expect(page.getByTestId("prop-x")).toHaveValue("240");
    await expect(page.getByTestId("prop-y")).toHaveValue("207");
  });
});

test.describe("U-11 marquee selection", () => {
  test("selects visible, unlocked top-level nodes it touches; Shift adds; groups count once", async ({ page }) => {
    const { document, group, a, b, rest } = withGroup([
      rect("C", 300, 200),
      rect("Locked", 150, 120, { locked: true }),
      rect("Hidden", 250, 120, { visible: false }),
      rect("D", 400, 40),
    ]);
    const [c, locked, hidden, d] = rest;
    await openDoc(page, document);
    // Touches the group's children, D, Locked and Hidden.
    await drag(page, await framePoint(page, 120, 20), await framePoint(page, 420, 170));
    await expectSelected(page, [group, d!], [a, b, locked!, hidden!, c!]);
    await expect(page.getByTestId("multi-count")).toHaveText("2 selected");
    // Shift adds C.
    await drag(page, await framePoint(page, 290, 190), await framePoint(page, 320, 210), { keys: ["Shift"] });
    await expectSelected(page, [group, d!, c!]);
    await expect(page.getByTestId("multi-count")).toHaveText("3 selected");
  });

  test("Escape cancels it, and a short drag clears the selection", async ({ page }) => {
    const { ids: [a, b] } = await openWith(page, [rect("A", 40, 40), rect("B", 140, 40)]);
    await selectLayer(page, b!);
    const from = await framePoint(page, 20, 20);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + 60, from.y + 50, { steps: 5 });
    await expect(page.getByTestId("marquee")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("marquee")).toHaveCount(0);
    await page.mouse.move(from.x + 200, from.y + 60, { steps: 3 });
    await page.mouse.up();
    await expectSelected(page, [b!], [a!]);

    await drag(page, from, { x: from.x + 2, y: from.y + 1 }, { steps: 2 });
    await expectSelected(page, [], [a!, b!]);
    await expect(page.getByTestId("prop-x")).toHaveCount(0);
  });
});

test.describe("U-12 copy and paste", () => {
  test("Cmd+C, Cmd+V pastes a copy offset by 10, then 20, selected, one undo step each", async ({ page }) => {
    const { file, ids: [a] } = await openWith(page, [rect("A", 40, 40)]);
    await selectLayer(page, a!);
    await page.locator("body").press("ControlOrMeta+c");
    await page.locator("body").press("ControlOrMeta+v");
    let children = await savedChildren(page, file);
    expect(children).toHaveLength(2);
    const first = children[1]!;
    expect(first.id).not.toBe(a);
    expect([first.x, first.y, first.name]).toEqual([50, 50, "A"]);
    await expectSelected(page, [first.id], [a!]);

    await page.locator("body").press("ControlOrMeta+v");
    children = await savedChildren(page, file);
    expect(children).toHaveLength(3);
    expect([children[2]!.x, children[2]!.y]).toEqual([60, 60]);
    await expectSelected(page, [children[2]!.id], [a!, first.id]);

    await undoButton(page).click();
    expect(await savedChildren(page, file)).toHaveLength(2);
    await undoButton(page).click();
    expect(await savedChildren(page, file)).toHaveLength(1);
  });

  test("copies a group with its children under new ids", async ({ page }) => {
    const { document, group, a, b } = withGroup();
    const file = await openDoc(page, document);
    await selectLayer(page, group);
    await page.locator("body").press("ControlOrMeta+c");
    await page.locator("body").press("ControlOrMeta+v");
    const children = await savedChildren(page, file);
    expect(children).toHaveLength(2);
    const [original, copy] = children as [GroupNode, GroupNode];
    expect(copy.type).toBe("group");
    expect(copy.x).toBe(original.x + 10);
    expect(copy.children.map((child) => child.name)).toEqual(["A", "B"]);
    const ids = new Set([group, a, b]);
    expect([copy.id, ...copy.children.map((child) => child.id)].some((id) => ids.has(id))).toBe(false);
    expect(copy.children.map((child) => [child.x, child.y])).toEqual(original.children.map((child) => [child.x, child.y]));
  });

  test("does nothing while a field has focus", async ({ page }) => {
    const { file, ids: [a] } = await openWith(page, [rect("A", 40, 40)]);
    await selectLayer(page, a!);
    await page.locator("body").press("ControlOrMeta+c");
    await page.getByTestId("prop-x").focus();
    await page.getByTestId("prop-x").press("ControlOrMeta+v");
    await page.getByTestId("prop-x").press("ControlOrMeta+c");
    await expect(undoButton(page)).toBeDisabled();
    expect(await savedChildren(page, file)).toHaveLength(1);
  });
});

test.describe("U-16 picking in groups", () => {
  test("click picks the group, double-click goes in, siblings, Escape goes back out", async ({ page }) => {
    const { document, group, a, b } = withGroup();
    await openDoc(page, document);
    const pointA = await center(shape(page, a));
    const pointB = await center(shape(page, b));
    await page.mouse.click(pointA.x, pointA.y);
    await expectSelected(page, [group], [a, b]);
    await page.mouse.dblclick(pointA.x, pointA.y);
    await expectSelected(page, [a], [group, b]);
    await page.mouse.click(pointB.x, pointB.y);
    await expectSelected(page, [b], [group, a]);
    await page.keyboard.press("Escape");
    await expectSelected(page, [group], [a, b]);
    await page.keyboard.press("Escape");
    await expectSelected(page, [], [group, a, b]);

    // Cmd/Ctrl+click picks the deepest node; a click on empty canvas leaves the group.
    await page.keyboard.down("ControlOrMeta");
    await page.mouse.click(pointA.x, pointA.y);
    await page.keyboard.up("ControlOrMeta");
    await expectSelected(page, [a], [group, b]);
    const empty = await framePoint(page, 500, 400);
    await page.mouse.click(empty.x, empty.y);
    await expectSelected(page, [], [group, a, b]);
    await page.mouse.click(pointB.x, pointB.y);
    await expectSelected(page, [group], [a, b]);

    // The layer panel still selects the child itself.
    await selectLayer(page, a);
    await expectSelected(page, [a], [group, b]);
  });

  test("dragging a child on the canvas moves the whole group", async ({ page }) => {
    const { document, group, a } = withGroup();
    const file = await openDoc(page, document);
    const before = (await savedNode(page, file, group)) as GroupNode;
    const from = await center(shape(page, a));
    await drag(page, from, { x: from.x + 30, y: from.y + 20 });
    const after = (await savedNode(page, file, group)) as GroupNode;
    expect([after.x - before.x, after.y - before.y]).toEqual([30, 20]);
    expect(after.children.map((child) => child.x)).toEqual(before.children.map((child) => child.x));
  });

  test("text editing on double-click: top-level at once, in a group once selected", async ({ page }) => {
    const seeded = addNodes(createEmptyDocument("Text"), [
      { type: "text", name: "Top", content: "Top", x: 40, y: 200, fontSize: 32, fill: "#000000" },
      { type: "text", name: "Inner", content: "Inner", x: 300, y: 200, fontSize: 32, fill: "#000000" },
      rect("Box", 300, 260),
    ]);
    const [top, inner, box] = seeded.nodes;
    const { document, group } = groupNodes(seeded.document, [inner!.id, box!.id]);
    await openDoc(page, document);
    const topPoint = await center(shape(page, top!.id));
    await page.mouse.dblclick(topPoint.x, topPoint.y);
    await expect(page.getByTestId("text-editor")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("text-editor")).toHaveCount(0);

    const innerPoint = await center(shape(page, inner!.id));
    await page.mouse.dblclick(innerPoint.x, innerPoint.y);
    await expectSelected(page, [inner!.id], [group.id]);
    await expect(page.getByTestId("text-editor")).toHaveCount(0);
    await page.mouse.dblclick(innerPoint.x, innerPoint.y);
    await expect(page.getByTestId("text-editor")).toBeVisible();
  });
});

test.describe("U-17 multi-selection panel", () => {
  test("shows the count, Mixed values, and edits all at once in one undo step", async ({ page }) => {
    const { file, ids: [a, b] } = await openWith(page, [
      rect("A", 40, 40, { opacity: 1, fill: "#E03131" }),
      rect("B", 140, 80, { opacity: 0.5, fill: "#1971C2", rotation: 30 }),
    ]);
    await selectLayer(page, a!);
    await selectLayer(page, b!, true);
    await expect(page.getByTestId("multi-count")).toHaveText("2 selected");
    await expect(page.getByTestId("prop-w")).toHaveCount(0);
    await expect(page.getByTestId("prop-rotation")).toHaveCount(0);
    const opacity = page.getByTestId("prop-opacity");
    await expect(opacity).toHaveValue("");
    await expect(opacity).toHaveAttribute("placeholder", "Mixed");
    await expect(page.getByTestId("prop-fill")).toHaveAttribute("placeholder", "Mixed");

    await opacity.fill("40");
    await opacity.press("Enter");
    await expect(opacity).toHaveValue("40");
    let saved = await savedChildren(page, file);
    expect(saved.map((node) => node.opacity)).toEqual([0.4, 0.4]);
    await undoButton(page).click();
    await expect(opacity).toHaveValue("");
    saved = await savedChildren(page, file);
    expect(saved.map((node) => node.opacity)).toEqual([1, 0.5]);
    await expect(undoButton(page)).toBeDisabled();
    await page.getByTestId("redo-button").click();
    await expect(opacity).toHaveValue("40");

    // X is the selection's left edge; a new X moves everything by the same amount.
    const x = page.getByTestId("prop-x");
    const left = await num(page, "prop-x");
    expect(left).toBe(40);
    await x.fill("100");
    await x.press("Enter");
    saved = await savedChildren(page, file);
    expect(saved.map((node) => node.x)).toEqual([100, 200]);
    expect(saved.map((node) => node.y)).toEqual([40, 80]);

    const fill = page.getByTestId("prop-fill");
    await fill.fill("#00ff00");
    await fill.press("Enter");
    saved = await savedChildren(page, file);
    expect(saved.map((node) => (node as { fill: unknown }).fill)).toEqual(["#00ff00", "#00ff00"]);
    await expect(fill).toHaveValue("#00ff00");
    await undoButton(page).click();
    saved = await savedChildren(page, file);
    expect(saved.map((node) => (node as { fill: unknown }).fill)).toEqual(["#E03131", "#1971C2"]);
  });

  test("text fields show for all-text selections", async ({ page }) => {
    const { file, ids: [a, b] } = await openWith(page, [
      { type: "text", content: "One", x: 40, y: 40, fontSize: 20, fill: "#000000" },
      { type: "text", content: "Two", x: 40, y: 140, fontSize: 30, fill: "#000000" },
    ]);
    await selectLayer(page, a!);
    await selectLayer(page, b!, true);
    const size = page.getByTestId("prop-font-size");
    await expect(size).toHaveAttribute("placeholder", "Mixed");
    await size.fill("24");
    await size.press("Enter");
    const saved = await savedChildren(page, file);
    expect(saved.map((node) => (node as { fontSize: number }).fontSize)).toEqual([24, 24]);
  });
});
