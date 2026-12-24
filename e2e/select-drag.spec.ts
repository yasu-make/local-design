import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { addNodes, createEmptyDocument, findNode, firstFrame, groupNodes } from "../src/core/document.js";
import { saveDocumentFile } from "../src/core/io.js";
import type { AddNodeInput, DesignDocument, DesignNode } from "../src/core/types.js";
import { tempDir } from "../tests/helpers.js";

const rect = (name: string, x: number, y: number, extra: Partial<AddNodeInput> = {}): AddNodeInput =>
  ({ type: "rect", name, x, y, width: 100, height: 80, fill: "#E03131", ...extra }) as AddNodeInput;

type Point = { x: number; y: number };

async function openDoc(page: Page, document: DesignDocument): Promise<string> {
  page.on("pageerror", (error) => {
    throw error;
  });
  const file = path.join(await tempDir("ld-e2e-select-drag-"), "select-drag.design.json");
  await saveDocumentFile(file, document);
  await page.goto(`/?file=${encodeURIComponent(file)}`);
  await expect(page.getByTestId("frame-surface")).toBeVisible();
  return file;
}

async function openWith(page: Page, inputs: AddNodeInput[]) {
  const { document, nodes } = addNodes(createEmptyDocument("Select drag"), inputs);
  return { file: await openDoc(page, document), ids: nodes.map((node) => node.id), document };
}

/** Group G holds A and B; `extra` nodes go on top of it. */
function withGroup(a: AddNodeInput, b: AddNodeInput, extra: AddNodeInput[] = []) {
  const seeded = addNodes(createEmptyDocument("Groups"), [a, b, ...extra]);
  const [na, nb, ...rest] = seeded.nodes.map((node) => node.id);
  const { document, group } = groupNodes(seeded.document, [na!, nb!]);
  return { document, group: group.id, a: na!, b: nb!, rest };
}

/** Frame coordinates to page coordinates, at any zoom. */
async function framePoint(page: Page, document: DesignDocument, x: number, y: number): Promise<Point> {
  const box = (await page.getByTestId("frame-surface").boundingBox())!;
  const zoom = box.width / firstFrame(document).width;
  return { x: box.x + x * zoom, y: box.y + y * zoom };
}

async function zoomOf(page: Page, document: DesignDocument): Promise<number> {
  return (await page.getByTestId("frame-surface").boundingBox())!.width / firstFrame(document).width;
}

async function drag(page: Page, from: Point, to: Point, { keys = [] as string[] } = {}) {
  await page.mouse.move(from.x, from.y);
  for (const key of keys) await page.keyboard.down(key);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await page.mouse.up();
  for (const key of keys) await page.keyboard.up(key);
}

async function clickWith(page: Page, at: Point, keys: string[]) {
  for (const key of keys) await page.keyboard.down(key);
  await page.mouse.click(at.x, at.y);
  for (const key of keys) await page.keyboard.up(key);
}

async function saved(page: Page, file: string): Promise<DesignDocument> {
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByTestId("status-text")).toHaveText("Saved");
  return JSON.parse(await readFile(file, "utf8")) as DesignDocument;
}

const nodeIn = (document: DesignDocument, id: string): DesignNode => findNode(document, id)!;
const row = (page: Page, id: string) => page.getByTestId(`layer-${id}`);
/** Selects from the layer row's icon, leaving no field focused. */
const selectRow = (page: Page, id: string, modifiers: Array<"Shift" | "ControlOrMeta"> = []) =>
  row(page, id).locator(".layer-type").click({ modifiers });
const undoButton = (page: Page) => page.getByTestId("undo-button");

async function expectSelected(page: Page, selected: string[], notSelected: string[] = []) {
  for (const id of selected) await expect(row(page, id), id).toHaveClass(/selected/);
  for (const id of notSelected) await expect(row(page, id), id).not.toHaveClass(/selected/);
}

test.describe("a press inside the selection drags it", () => {
  for (const { rotation, zoomIn } of [
    { rotation: 0, zoomIn: false },
    { rotation: 30, zoomIn: true },
  ]) {
    test(`the selected node behind another moves; a click picks the front one (rotation ${rotation}, zoom ${zoomIn ? "in" : "100%"})`, async ({ page }) => {
      // Front covers Back's center.
      const { file, ids: [back, front], document } = await openWith(page, [
        rect("Back", 100, 100, { width: 120, height: 80, rotation }),
        rect("Front", 140, 120, { width: 40, height: 40, fill: "#1971C2" }),
      ]);
      if (zoomIn) await page.getByTestId("zoom-in").click();
      const zoom = await zoomOf(page, document);
      if (zoomIn) expect(zoom).not.toBe(1);
      await selectRow(page, back!);
      const from = await framePoint(page, document, 160, 140);
      await drag(page, from, { x: from.x + 40 * zoom, y: from.y + 30 * zoom });
      await expectSelected(page, [back!], [front!]);
      let after = await saved(page, file);
      expect(nodeIn(after, back!).x).toBeCloseTo(140, 5);
      expect(nodeIn(after, back!).y).toBeCloseTo(130, 5);
      expect([nodeIn(after, front!).x, nodeIn(after, front!).y]).toEqual([140, 120]);

      // A click without moving on the same spot picks the front node, and nothing moves.
      const on = await framePoint(page, document, 160, 140);
      await page.mouse.click(on.x, on.y);
      await expectSelected(page, [front!], [back!]);
      after = await saved(page, file);
      expect(nodeIn(after, back!).x).toBeCloseTo(140, 5);
      expect([nodeIn(after, front!).x, nodeIn(after, front!).y]).toEqual([140, 120]);
    });

    test(`a multi-selection moves together from one of its nodes; a click keeps only that one (rotation ${rotation}, zoom ${zoomIn ? "in" : "100%"})`, async ({ page }) => {
      const { file, ids: [a, b, c], document } = await openWith(page, [
        rect("A", 40, 40, { rotation }),
        rect("B", 220, 40),
        rect("C", 40, 220),
      ]);
      if (zoomIn) await page.getByTestId("zoom-in").click();
      const zoom = await zoomOf(page, document);
      await selectRow(page, a!);
      await selectRow(page, b!, ["ControlOrMeta"]);
      const from = await framePoint(page, document, 90, 80);
      await drag(page, from, { x: from.x + 30 * zoom, y: from.y + 20 * zoom });
      await expectSelected(page, [a!, b!], [c!]);
      const after = await saved(page, file);
      expect(nodeIn(after, a!).x).toBeCloseTo(70, 5);
      expect(nodeIn(after, a!).y).toBeCloseTo(60, 5);
      expect(nodeIn(after, b!).x).toBeCloseTo(250, 5);
      expect(nodeIn(after, b!).y).toBeCloseTo(60, 5);
      expect([nodeIn(after, c!).x, nodeIn(after, c!).y]).toEqual([40, 220]);

      const on = await framePoint(page, document, 120, 100);
      await page.mouse.click(on.x, on.y);
      await expectSelected(page, [a!], [b!, c!]);
    });
  }

  test("a selected child moves through a sibling that covers it", async ({ page }) => {
    const { document, group, a, b } = withGroup(rect("A", 40, 40), rect("B", 80, 60, { fill: "#1971C2" }));
    const file = await openDoc(page, document);
    await selectRow(page, a);
    // (110, 90) is inside A and under B, which is in front.
    const from = await framePoint(page, document, 110, 90);
    await drag(page, from, { x: from.x + 50, y: from.y + 10 });
    await expectSelected(page, [a], [b, group]);
    const after = await saved(page, file);
    // Children are stored relative to the group, which starts at A's corner (40, 40).
    expect([nodeIn(after, a).x, nodeIn(after, a).y]).toEqual([50, 10]);
    expect([nodeIn(after, b).x, nodeIn(after, b).y]).toEqual([40, 20]);
  });

  test("a press between a group's children or between glyphs drags the selection", async ({ page }) => {
    const { document, group, a, b, rest: [text] } = withGroup(rect("A", 40, 40), rect("B", 240, 40), [
      { type: "text", name: "T", x: 40, y: 300, content: "I          I", fontSize: 80, fill: "#000000" },
    ]);
    const file = await openDoc(page, document);
    await selectRow(page, group);
    const gap = await framePoint(page, document, 190, 80);
    // The gap shows no node.
    expect(await page.evaluate(({ x, y }) => window.document.elementFromPoint(x, y)?.closest("[data-node-id]") ?? null, gap)).toBeNull();
    await drag(page, gap, { x: gap.x + 20, y: gap.y + 30 });
    await expectSelected(page, [group]);
    let after = await saved(page, file);
    expect([nodeIn(after, group).x, nodeIn(after, group).y]).toEqual([60, 70]);
    expect([nodeIn(after, a).x, nodeIn(after, a).y]).toEqual([0, 0]);
    expect([nodeIn(after, b).x, nodeIn(after, b).y]).toEqual([200, 0]);

    await selectRow(page, text!);
    const textNode = nodeIn(after, text!);
    // The blank between the two glyphs. SVG text hits by character cell, so it counts as the text itself.
    const between = await framePoint(page, document, textNode.x + textNode.width / 2, textNode.y + textNode.height / 2);
    await drag(page, between, { x: between.x + 15, y: between.y - 25 });
    await expectSelected(page, [text!]);
    after = await saved(page, file);
    expect([nodeIn(after, text!).x, nodeIn(after, text!).y]).toEqual([textNode.x + 15, textNode.y - 25]);
  });

  test("a locked node in front does not stop the selection behind it from moving", async ({ page }) => {
    const { file, ids: [back, front], document } = await openWith(page, [
      rect("Back", 100, 100),
      rect("Front", 120, 110, { locked: true, fill: "#1971C2" }),
    ]);
    await selectRow(page, back!);
    const from = await framePoint(page, document, 150, 140);
    await drag(page, from, { x: from.x + 25, y: from.y + 35 });
    await expectSelected(page, [back!], [front!]);
    let after = await saved(page, file);
    expect([nodeIn(after, back!).x, nodeIn(after, back!).y]).toEqual([125, 135]);
    expect([nodeIn(after, front!).x, nodeIn(after, front!).y]).toEqual([120, 110]);
    // A click on the locked node keeps the selection.
    const on = await framePoint(page, document, 200, 180);
    await page.mouse.click(on.x, on.y);
    await expectSelected(page, [back!], [front!]);
    after = await saved(page, file);
    expect([nodeIn(after, back!).x, nodeIn(after, back!).y]).toEqual([125, 135]);
  });

  test("a press outside the selection selects that node and moves it at once", async ({ page }) => {
    const { file, ids: [a, c], document } = await openWith(page, [rect("A", 40, 40), rect("C", 40, 220)]);
    await selectRow(page, a!);
    const from = await framePoint(page, document, 90, 260);
    await drag(page, from, { x: from.x + 30, y: from.y + 10 });
    await expectSelected(page, [c!], [a!]);
    const after = await saved(page, file);
    expect([nodeIn(after, c!).x, nodeIn(after, c!).y]).toEqual([70, 230]);
    expect([nodeIn(after, a!).x, nodeIn(after, a!).y]).toEqual([40, 40]);
  });

  test("Escape mid-drag puts the selection back; a drag is one undo step", async ({ page }) => {
    const { file, ids: [back, front], document } = await openWith(page, [
      rect("Back", 100, 100),
      rect("Front", 120, 110, { fill: "#1971C2" }),
    ]);
    await selectRow(page, back!);
    const from = await framePoint(page, document, 150, 140);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + 40, from.y + 40, { steps: 5 });
    await expect(page.getByTestId("prop-x")).toHaveValue("140");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("prop-x")).toHaveValue("100");
    await page.mouse.up();
    await expectSelected(page, [back!], [front!]);
    await expect(page.getByTestId("prop-x")).toHaveValue("100");
    await expect(undoButton(page)).toBeDisabled();

    await drag(page, from, { x: from.x + 40, y: from.y + 40 });
    await expect(page.getByTestId("prop-x")).toHaveValue("140");
    await undoButton(page).click();
    await expect(page.getByTestId("prop-x")).toHaveValue("100");
    await expect(page.getByTestId("prop-y")).toHaveValue("100");
    await expect(undoButton(page)).toBeDisabled();
    const after = await saved(page, file);
    expect([nodeIn(after, back!).x, nodeIn(after, back!).y]).toEqual([100, 100]);
  });

  test("Shift inside the selection: a click adds or removes on release, a drag keeps the selection", async ({ page }) => {
    const { file, ids: [back, front], document } = await openWith(page, [
      rect("Back", 100, 100),
      rect("Front", 120, 110, { fill: "#1971C2" }),
    ]);
    await selectRow(page, back!);
    const on = await framePoint(page, document, 150, 140);
    await clickWith(page, on, ["Shift"]);
    await expectSelected(page, [back!, front!]);
    await clickWith(page, on, ["Shift"]);
    await expectSelected(page, [back!], [front!]);
    // Shift held through a drag: the selection stays and the move keeps to one axis.
    await drag(page, on, { x: on.x + 40, y: on.y + 6 }, { keys: ["Shift"] });
    await expectSelected(page, [back!], [front!]);
    const after = await saved(page, file);
    expect([nodeIn(after, back!).x, nodeIn(after, back!).y]).toEqual([140, 100]);
    expect([nodeIn(after, front!).x, nodeIn(after, front!).y]).toEqual([120, 110]);
  });
});

test.describe("multi-selection", () => {
  /** Five top-level rects; the panel lists them front first: E, D, C, B, A. */
  const five = () => ["A", "B", "C", "D", "E"].map((name, index) => rect(name, 20 + index * 110, 40, { width: 80 }));

  test("layer panel: Shift selects a range either way, Cmd/Ctrl toggles and moves the anchor", async ({ page }) => {
    const { ids } = await openWith(page, five());
    const [a, b, c, d, e] = ids as [string, string, string, string, string];
    await selectRow(page, d);
    await selectRow(page, b, ["Shift"]);
    await expectSelected(page, [d, c, b], [e, a]);
    // Bottom to top, from the same anchor.
    await selectRow(page, e, ["Shift"]);
    await expectSelected(page, [e, d], [c, b, a]);

    await selectRow(page, a);
    await selectRow(page, c, ["ControlOrMeta"]);
    await expectSelected(page, [a, c], [b, d, e]);
    await selectRow(page, a, ["ControlOrMeta"]);
    await expectSelected(page, [c], [a, b, d, e]);
    // The anchor is now A (the last Cmd/Ctrl click), even though A was taken out.
    await selectRow(page, c, ["Shift"]);
    await expectSelected(page, [a, b, c], [d, e]);
    // Cmd/Ctrl moved the anchor to D: Shift goes from there.
    await selectRow(page, d, ["ControlOrMeta"]);
    await selectRow(page, e, ["Shift"]);
    await expectSelected(page, [d, e], [a, b, c]);
  });

  test("layer panel: a range runs through a group's children in panel order", async ({ page }) => {
    const { document, group, a, b, rest: [top] } = withGroup(rect("A", 40, 40), rect("B", 200, 40), [rect("Top", 40, 200)]);
    const seeded = addNodes(document, [rect("Front", 300, 300)]);
    const front = seeded.nodes[0]!.id;
    // The panel lists Front, Top, G, B, A.
    await openDoc(page, seeded.document);
    await selectRow(page, top!);
    await selectRow(page, b, ["Shift"]);
    await expectSelected(page, [top!, group, b], [a, front]);
    await selectRow(page, front, ["Shift"]);
    await expectSelected(page, [front, top!], [group, b, a]);
  });

  test("layer panel: modified clicks on the name select instead of renaming", async ({ page }) => {
    const { ids } = await openWith(page, five());
    const [a, b, c] = ids as [string, string, string];
    await page.getByTestId(`layer-name-${a}`).click();
    await expectSelected(page, [a]);
    await page.getByTestId(`layer-name-${c}`).click({ modifiers: ["ControlOrMeta"] });
    await expectSelected(page, [a, c], [b]);
    await expect(page.getByTestId(`layer-name-${c}`)).not.toBeFocused();
    await page.getByTestId(`layer-name-${c}`).click({ modifiers: ["ControlOrMeta"] });
    await expectSelected(page, [a], [b, c]);
    // The anchor is C, the last Cmd/Ctrl click.
    await page.getByTestId(`layer-name-${b}`).click({ modifiers: ["Shift"] });
    await expectSelected(page, [b, c], [a]);
    await expect(page.getByTestId(`layer-name-${b}`)).not.toBeFocused();
  });

  test("canvas: Shift adds and removes; Cmd/Ctrl+Shift adds and removes the deepest node", async ({ page }) => {
    const { document, group, a, b, rest: [c] } = withGroup(rect("A", 40, 40), rect("B", 200, 40), [rect("C", 40, 220)]);
    await openDoc(page, document);
    const onA = await framePoint(page, document, 90, 80);
    const onC = await framePoint(page, document, 90, 260);
    await page.mouse.click(onC.x, onC.y);
    await expectSelected(page, [c!], [group, a, b]);
    await clickWith(page, onA, ["Shift"]);
    await expectSelected(page, [c!, group], [a, b]);
    await clickWith(page, onA, ["Shift"]);
    await expectSelected(page, [c!], [group, a, b]);

    await clickWith(page, onA, ["ControlOrMeta", "Shift"]);
    await expectSelected(page, [c!, a], [group, b]);
    await clickWith(page, onA, ["ControlOrMeta", "Shift"]);
    await expectSelected(page, [c!], [group, a, b]);
    // Cmd/Ctrl alone picks the deepest node instead.
    await clickWith(page, onA, ["ControlOrMeta"]);
    await expectSelected(page, [a], [group, b, c!]);
  });
});

test("outside and crossing nodes stay editable through zoom, pan and marquee", async ({ page }) => {
  const seeded = addNodes(createEmptyDocument({ frame: { width: 200, height: 200 } }), [
    rect("Outside", 230, 80), rect("Crossing", -40, 40),
  ]);
  const [outside, crossing] = seeded.nodes.map(n => n.id);
  const doc = seeded.document;
  firstFrame(doc).adjust = { brightness: 0.1 };
  const file = await openDoc(page, doc);
  const point = (x: number, y: number) => framePoint(page, doc, x, y);
  await clickWith(page, await point(-20, 70), []);
  await expectSelected(page, [crossing]);
  await page.getByTestId("zoom-out").click();
  const pan = await point(100, 100);
  await drag(page, pan, { x: pan.x + 20, y: pan.y + 20 }, { keys: ["Space"] });
  expect((await point(100, 100)).x).toBeCloseTo(pan.x + 20, 1);
  await drag(page, await point(-60, 15), await point(350, 180));
  await expectSelected(page, [crossing, outside]);
  await page.keyboard.press("Escape");
  await clickWith(page, await point(280, 120), []);
  await expectSelected(page, [outside], [crossing]);
  // The top edge snaps to the frame midline even outside the frame.
  await drag(page, await point(280, 120), await point(305, 142.5));
  await drag(page, await point(355, 180), await point(380, 205));
  const rotate = (await page.locator('[data-handle="rotate"]').boundingBox())!;
  await drag(page, { x: rotate.x + rotate.width / 2, y: rotate.y + rotate.height / 2 }, await point(410, 152.5), { keys: ["Shift"] });
  const node = nodeIn(await saved(page, file), outside);
  expect(node.x).toBeCloseTo(255, 1);
  expect(node.y).toBeCloseTo(100, 1);
  expect(node.width).toBeCloseTo(125, 1);
  expect(node.height).toBeCloseTo(105, 1);
  expect(node.rotation).toBe(90);
});

test("a rotated group's child previews its final position and cancels cleanly", async ({ page }) => {
  const seeded = addNodes(createEmptyDocument("Group"), [{
    type: "group", x: 140, y: 100, width: 120, height: 80, rotation: 30,
    children: [rect("Child", 0, 0, { rotation: 15 })],
  }]);
  const group = seeded.nodes[0];
  if (group.type !== "group") throw new Error("Expected group");
  const child = group.children[0];
  await openDoc(page, seeded.document);
  const shape = page.locator(`.frame-surface [data-node-id="${child.id}"] rect`);
  await shape.click({ modifiers: ["ControlOrMeta"] });
  const original = await shape.boundingBox();
  for (const name of ["se", "rotate"]) {
    const handle = page.locator(`[data-handle="${name}"][data-node-id="${child.id}"]`);
    for (const cancel of [true, false]) {
      const box = (await handle.boundingBox())!;
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x + 42, box.y + 38, { steps: 8 });
      const during = await shape.boundingBox();
      expect(during).not.toEqual(original);
      await expect(undoButton(page)).toBeDisabled();
      if (cancel) await page.keyboard.press("Escape");
      await page.mouse.up();
      if (!cancel) {
        expect(await shape.boundingBox()).toEqual(during);
        await undoButton(page).click();
      }
      await expect(undoButton(page)).toBeDisabled();
      expect(await shape.boundingBox()).toEqual(original);
    }
  }
});
