import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { addNodes, createEmptyDocument } from "../src/core/document.js";
import { saveDocumentFile } from "../src/core/io.js";
import type { AddNodeInput } from "../src/core/types.js";
import { runCli, tempDir } from "../tests/helpers.js";

const BOX: AddNodeInput = { type: "rect", name: "Box", x: 40, y: 40, width: 80, height: 50, fill: "#E03131" };

/** Opens a document with the nodes and fails the test on any uncaught page error. */
async function openWith(page: Page, inputs: AddNodeInput[]): Promise<{ file: string; ids: string[] }> {
  page.on("pageerror", (error) => {
    throw error;
  });
  const { document, nodes } = addNodes(createEmptyDocument("Inputs"), inputs);
  const file = path.join(await tempDir("ld-e2e-inputs-"), "inputs.design.json");
  await saveDocumentFile(file, document);
  await page.goto(`/?file=${encodeURIComponent(file)}`);
  await expect(page.getByTestId("frame-surface")).toBeVisible();
  return { file, ids: nodes.map((node) => node.id) };
}

const fillOf = (page: Page, id: string) =>
  page.locator(`.frame-surface [data-node-id='${id}'] rect`).first().getAttribute("fill").then((fill) => fill?.toLowerCase());

async function undo(page: Page): Promise<void> {
  await page.getByTestId("undo-button").click();
}

test("hex field takes a typed color and commits once", async ({ page }) => {
  const { ids: [id] } = await openWith(page, [BOX]);
  await page.getByTestId(`layer-${id}`).locator(".layer-type").click();
  const hex = page.getByTestId("prop-fill");
  await hex.click();
  await hex.press("ControlOrMeta+a");
  await hex.pressSequentially("#ff0000");
  await expect(hex).toHaveValue("#ff0000");
  await hex.press("Enter");
  await expect.poll(() => fillOf(page, id)).toBe("#ff0000");
  await expect(page.getByTestId("error-text")).toHaveCount(0);
  await undo(page);
  await expect.poll(() => fillOf(page, id)).toBe("#e03131");
  await expect(page.getByTestId("undo-button")).toBeDisabled();

  // A bad color goes back and says why.
  await hex.fill("#zz");
  await hex.press("Tab");
  await expect(hex).toHaveValue("#E03131");
  await expect(page.getByTestId("error-text")).toContainText("color");
  await expect(page.getByTestId("undo-button")).toBeDisabled();
});

test("bad values go back and say why", async ({ page }) => {
  const { ids: [id] } = await openWith(page, [{ ...BOX, stroke: "#111111", strokeWidth: 2 }]);
  await page.getByTestId(`layer-${id}`).locator(".layer-type").click();
  for (const [testId, bad, before] of [
    ["prop-radius", "-5", "0"],
    ["prop-stroke-width", "-3", "2"],
  ] as const) {
    const field = page.getByTestId(testId);
    await field.fill(bad);
    await field.press("Enter");
    await expect(field).toHaveValue(before);
    await expect(page.getByTestId("error-text")).toContainText("0 or more");
  }
  const name = page.getByTestId(`layer-name-${id}`);
  await name.fill("");
  await name.press("Enter");
  await expect(name).toHaveValue("Box");
  await expect(page.getByTestId("error-text")).toContainText("empty");
  await expect(page.getByTestId("undo-button")).toBeDisabled();
});

test("typing in X, a layer name, and a gradient angle is one undo step each", async ({ page }) => {
  const { ids: [id] } = await openWith(page, [BOX]);
  await page.getByTestId(`layer-${id}`).locator(".layer-type").click();

  const x = page.getByTestId("prop-x");
  await x.click();
  await x.press("ControlOrMeta+a");
  await x.pressSequentially("123");
  await x.press("Enter");
  await expect(x).toHaveValue("123");
  await undo(page);
  await expect(x).toHaveValue("40");
  await expect(page.getByTestId("undo-button")).toBeDisabled();

  const name = page.getByTestId(`layer-name-${id}`);
  await name.click();
  await name.press("ControlOrMeta+a");
  await name.pressSequentially("Hero");
  await name.press("Enter");
  await expect(name).toHaveValue("Hero");
  await undo(page);
  await expect(name).toHaveValue("Box");
  await expect(page.getByTestId("undo-button")).toBeDisabled();

  await page.getByTestId("prop-fill-kind").selectOption("linear");
  await undo(page);
  await page.getByTestId("prop-fill-kind").selectOption("linear");
  const angle = page.getByTestId("prop-fill-angle");
  await angle.click();
  await angle.press("ControlOrMeta+a");
  await angle.pressSequentially("135");
  await angle.press("Enter");
  await expect(angle).toHaveValue("135");
  await undo(page);
  await expect(angle).toHaveValue("90");
});

test("save during a conflict keeps the file on disk", async ({ page }) => {
  const { file, ids: [id] } = await openWith(page, [BOX]);
  await page.getByTestId(`layer-${id}`).locator(".layer-type").click();
  // Enter commits and keeps focus, so autosave waits.
  const x = page.getByTestId("prop-x");
  await x.fill("60");
  await x.press("Enter");
  await expect(page.getByTestId("status-text")).toHaveText("Unsaved");

  await runCli(["update-node", file, id, "--x", "222"]);
  await expect(page.getByTestId("conflict-reload")).toBeVisible({ timeout: 10_000 });

  const diskX = async () => JSON.parse(await readFile(file, "utf8")).pages[0].frames[0].children[0].x as number;
  await page.getByTestId("save-button").click();
  await expect(page.getByTestId("error-text")).toContainText("Choose Keep mine or Reload");
  await page.locator("body").press("ControlOrMeta+s");
  // Give a save time to land before checking the file.
  await page.waitForTimeout(800);
  expect(await diskX()).toBe(222);
  await expect(page.getByTestId("status-text")).toHaveText("Unsaved");
  await expect(page.getByTestId("conflict-reload")).toBeVisible();
});

test("closing the tab with unsaved changes asks first", async ({ page }) => {
  const { ids: [id] } = await openWith(page, [BOX]);
  await page.getByTestId(`layer-${id}`).locator(".layer-type").click();
  const x = page.getByTestId("prop-x");
  await x.fill("60");
  await x.press("Enter");
  await expect(page.getByTestId("status-text")).toHaveText("Unsaved");
  const dialog = page.waitForEvent("dialog");
  await page.close({ runBeforeUnload: true });
  const shown = await dialog;
  expect(shown.type()).toBe("beforeunload");
  await shown.dismiss();
});
