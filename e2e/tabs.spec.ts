import { resolveRealPath } from "../src/core/paths.js";
import { expect, test, type Page } from "@playwright/test";
import { addNodes, createEmptyDocument } from "../src/core/document.js";
import { saveDocumentFile } from "../src/core/io.js";
import { tempFile } from "../tests/helpers.js";

async function setup(page: Page) {
  const file = await tempFile("alpha.design.json");
  const seed = addNodes(createEmptyDocument("Alpha"), [
    { type: "rect", name: "Alpha rectangle", x: 32, y: 20, width: 40, height: 40 },
  ]);
  await saveDocumentFile(file, seed.document);
  await page.goto("/?lang=en&file=" + encodeURIComponent(file));
  await page.getByTestId("layer-" + seed.nodes[0].id).locator(".layer-type").click();
  await page.getByTestId("zoom-in").click();
  await page.keyboard.press("Control+c");
  await page.getByRole("button", { name: "New Tab", exact: true }).click();
  await expect(page.getByRole("tab")).toHaveCount(2);
  expect(new URL(page.url()).searchParams.has("file")).toBe(false);
  return resolveRealPath(file);
}

async function drop(page: Page, source: string) {
  await page.evaluate(content => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File([content], "other.design.json", { lastModified: 10 }));
    document.body.dispatchEvent(new DragEvent("drop", { bubbles: true, dataTransfer }));
  }, source);
  await expect(page.getByTestId("file-name")).toHaveText("imported.design.json");
}

test("reuse start, switch, paste, deduplicate and close", async ({ page }) => {
  const file = await setup(page);
  const source = JSON.stringify(createEmptyDocument("Other"));
  await drop(page, source);
  const tabs = page.getByRole("tab");
  await expect(tabs).toHaveCount(2);
  await page.keyboard.press("Control+v");
  await expect(page.locator(".layer")).toHaveCount(1);
  await page.keyboard.press("Control+z");
  await tabs.first().click();
  await expect(page.getByTestId("prop-x")).toHaveValue("32");
  await expect(page.getByTestId("zoom-label")).toContainText("125");
  await expect(page.getByTestId("undo-button")).toBeDisabled();
  await drop(page, source);
  await expect(tabs).toHaveCount(2);
  await expect(page.getByTestId("redo-button")).toBeEnabled();
  await page.keyboard.press("Control+Shift+z");
  await expect(page.locator(".layer")).toHaveCount(1);
  for (const [key, index] of [["Control+Tab", 0], ["Control+Shift+Tab", 1], ["Control+Shift+BracketLeft", 0],
    ["Control+Shift+BracketRight", 1], ["Control+1", 0], ["Control+9", 1]] as const) {
    await page.keyboard.press(key);
    await expect(tabs.nth(index)).toHaveAttribute("aria-selected", "true");
  }
  await expect(page.getByTestId("status-text")).toHaveText("Saved");
  await page.keyboard.press("Control+w");
  await expect(tabs).toHaveCount(1);
  expect(new URL(page.url()).searchParams.get("file")).toBe(file);
  page.once("dialog", d => d.dismiss());
  await page.keyboard.press("ArrowRight");
  await page.getByRole("button", { name: "Close Tab" }).click();
  await expect(page.getByTestId("prop-x")).toHaveValue("33");
  page.once("dialog", d => d.accept());
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Control+w");
  await expect(page.getByTestId("quick-blank")).toBeVisible();
});

for (const method of ["button", "menu", "drag"]) {
  test("detach via " + method + " preserves edits, selection, view and history", async ({ page }) => {
    await setup(page);
    const tab = page.getByRole("tab").first();
    await tab.click();
    const transform = await page.getByTestId("world").getAttribute("style");
    const popup = page.waitForEvent("popup");
    await page.keyboard.press("ArrowRight");
    if (method === "drag") {
      const box = (await tab.boundingBox())!;
      await page.mouse.move(box.x + 15, box.y + 10);
      await page.mouse.down();
      await page.mouse.move(box.x + 15, 100, { steps: 4 });
      await expect(page.locator(".detach-hint")).toBeVisible();
      await page.mouse.up();
    } else {
      if (method === "menu") await tab.click({ button: "right" });
      await page.getByRole(method === "menu" ? "menuitem" : "button", { name: "Open in New Window" }).click();
    }
    const child = await popup;
    await expect(child.getByTestId("prop-x")).toHaveValue("33");
    await expect(child.getByTestId("world")).toHaveAttribute("style", transform!);
    await expect(page.getByRole("tab")).toHaveCount(1);
    await expect(child.getByRole("button", { name: "Open in New Window" })).toBeDisabled();
    expect(await child.evaluate(() => Object.keys(localStorage).filter(k => k.includes("handoff")))).toEqual([]);
    await child.keyboard.press("Control+z");
    await expect(child.getByTestId("prop-x")).toHaveValue("32");
    await expect(child.getByTestId("redo-button")).toBeEnabled();
  });
}

test("blocked popup keeps the unsaved source", async ({ page }) => {
  await setup(page);
  await page.keyboard.press("Control+1");
  await page.evaluate(() => { window.open = () => null; });
  await page.keyboard.press("ArrowRight");
  await page.getByRole("button", { name: "Open in New Window" }).click();
  await expect(page.getByRole("alert")).toContainText("Allow pop-ups");
  await expect(page.getByRole("tab")).toHaveCount(2);
  await expect(page.getByTestId("prop-x")).toHaveValue("33");
});

test("a hidden conflict keeps its warning, unsaved edit and stamp through detach", async ({ page }) => {
  const file = await setup(page);
  const tab = page.getByRole("tab").first();
  await tab.click();
  const x = page.getByTestId("prop-x");
  await x.fill("55");
  await x.press("Enter");
  await saveDocumentFile(file, createEmptyDocument("External"));
  await expect(page.getByTestId("conflict-keep")).toBeVisible();
  await page.keyboard.press("Control+9");
  await expect(tab).toContainText("!");
  await expect(tab).toContainText("•");
  await expect(page).not.toHaveTitle(/^•/);
  const warning = page.waitForEvent("dialog");
  await page.close({ runBeforeUnload: true });
  const dialog = await warning;
  expect(dialog.type()).toBe("beforeunload");
  await dialog.dismiss();
  await tab.click({ button: "right" });
  const popup = page.waitForEvent("popup");
  await page.getByRole("menuitem", { name: "Open in New Window" }).click();
  const child = await popup;
  await expect(child.getByTestId("prop-x")).toHaveValue("55");
  await expect(child.getByTestId("conflict-keep")).toBeVisible();
  await expect(child).toHaveTitle(/^•/);
  await child.getByTestId("conflict-keep").click();
  await expect(child.getByTestId("status-text")).toHaveText("Saved");
  await expect(page.getByRole("tab")).toHaveCount(1);
});

test("more than six document tabs keep watching and switching", async ({ page }) => {
  const file = await setup(page);
  for (let i = 1; i <= 7; i++) {
    await page.evaluate(content => {
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(new File([content], "copy.design.json"));
      document.body.dispatchEvent(new DragEvent("drop", { bubbles: true, dataTransfer }));
    }, JSON.stringify(createEmptyDocument("Copy " + i)));
    await expect(page.getByRole("tab")).toHaveCount(i + 1);
  }
  const external = addNodes(createEmptyDocument("External"), [
    { type: "rect", name: "Updated", x: 20, y: 10, width: 10, height: 12 },
  ]);
  await saveDocumentFile(file, external.document);
  await page.keyboard.press("Control+1");
  await expect(page.getByTestId("layer-" + external.nodes[0].id)).toBeVisible();
  await page.keyboard.press("Control+8");
  await expect(page.getByRole("tab").last()).toHaveAttribute("aria-selected", "true");
});

test("detach an empty start tab only after the recipient mounts", async ({ page }) => {
  await setup(page);
  const popup = page.waitForEvent("popup");
  await page.getByRole("button", { name: "Open in New Window" }).click();
  const child = await popup;
  await expect(child.getByTestId("quick-blank")).toBeVisible();
  await expect(page.getByRole("tab")).toHaveCount(1);
  await expect(page.getByTestId("prop-x")).toHaveValue("32");
});

test("handoff storage is opaque and the child releases its opener", async ({ page }) => {
  await setup(page);
  await page.getByRole("tab").first().click();
  const entries = await page.evaluateHandle(() => {
    const writes: string[] = [];
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith("local-design:handoff:")) writes.push(value);
      original.call(this, key, value);
    };
    return writes;
  });
  const popup = page.waitForEvent("popup");
  await page.getByRole("button", { name: "Open in New Window" }).click();
  const child = await popup;
  await expect(child.getByTestId("prop-x")).toHaveValue("32");
  await expect(page.getByRole("tab")).toHaveCount(1);
  expect(await child.evaluate(() => window.opener === null)).toBe(true);
  expect(child.url()).not.toContain("handoff");
  const [raw] = await entries.jsonValue();
  expect(Object.keys(JSON.parse(raw)).sort()).toEqual(["ciphertext", "expires"]);
  expect(raw).not.toContain("alpha.design.json");
});

test("invalid or duplicate navigation parameters never load a file", async ({ page }) => {
  const files: string[] = [];
  page.on("request", request => {
    if (new URL(request.url()).pathname === "/api/document") files.push(request.url());
  });
  for (const query of ["file=../bad.design.json", "file=x.design.json&file=y.design.json",
    "file=a.design.json&handoff=invalid", "handoff=bad", "#handoff"]) {
    await page.goto("/?" + query);
    await expect(page.getByTestId("error-text")).toBeVisible();
    expect(page.url()).not.toContain("handoff");
    expect(new URL(page.url()).searchParams.has("file")).toBe(false);
  }
  expect(files).toEqual([]);
});

test("storage failure keeps the original editor usable", async ({ page }) => {
  await setup(page);
  await page.keyboard.press("Control+1");
  await page.evaluate(() => {
    Storage.prototype.setItem = () => { throw new DOMException("Storage full", "QuotaExceededError"); };
  });
  await page.getByRole("button", { name: "Open in New Window" }).click();
  await expect(page.getByRole("alert")).toContainText("Could not move");
  await expect(page.getByRole("tab")).toHaveCount(2);
  await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId("prop-x")).toHaveValue("33");
});

test("switching tabs ends a layer drag and releases document input", async ({ page }) => {
  await setup(page);
  await page.keyboard.press("Control+1");
  const row = (await page.locator(".layer-type").first().boundingBox())!;
  await page.mouse.move(row.x + 3, row.y + 3);
  await page.mouse.down();
  await page.mouse.move(row.x + 30, row.y + 3);
  await expect(page.locator("body")).toHaveClass(/layer-dragging/);
  await page.keyboard.press("Control+9");
  await expect(page.locator("body")).not.toHaveClass(/layer-dragging/);
  await page.mouse.up();
  await expect(page.getByTestId("quick-blank")).toBeVisible();
});

test("tampered storage aborts the handoff and clears the entry", async ({ page }) => {
  await setup(page);
  await page.keyboard.press("Control+1");
  await page.evaluate(() => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      original.call(this, key, key.startsWith("local-design:handoff:") ? "{}" : value);
    };
  });
  await page.getByRole("button", { name: "Open in New Window" }).click();
  await expect(page.getByRole("alert")).toContainText("Could not move");
  await expect(page.getByRole("tab")).toHaveCount(2);
  expect(await page.evaluate(() => Object.keys(localStorage).filter(k => k.includes("handoff")))).toEqual([]);
  await expect(page.getByTestId("prop-x")).toHaveValue("32");
});

test("Home tabs keep the add button adjacent and accessible when the strip overflows", async ({ page }) => {
  await page.goto("/?lang=ja");
  const strip = page.getByRole("tablist");
  const add = page.getByRole("button", { name: "新しいタブ", exact: true });
  const detach = page.getByRole("button", { name: "新しいウインドウで開く" });
  const tabs = strip.getByRole("tab");
  const active = strip.locator('.file-tab[data-active="true"]');
  const right = (box: { x: number; width: number }) => box.x + box.width;

  await expect(tabs).toHaveText("Home");
  await expect(tabs).toHaveAttribute("title", "Home");
  await add.click();
  await expect(tabs).toHaveText(["Home", "Home"]);
  const last = (await strip.locator(".file-tab").last().boundingBox())!;
  const adjacent = (await add.boundingBox())!;
  expect(adjacent.x - right(last)).toBeGreaterThanOrEqual(0);
  expect(adjacent.x - right(last)).toBeLessThanOrEqual(4);
  expect(right(adjacent)).toBeLessThan((await detach.boundingBox())!.x);

  for (let i = 0; i < 6; i++) await add.click();
  await page.setViewportSize({ width: 720, height: 720 });
  await expect(active).toBeInViewport({ ratio: 1 });
  const viewport = (await strip.boundingBox())!;
  const pinned = (await add.boundingBox())!;
  const action = (await detach.boundingBox())!;
  expect(await strip.evaluate(el => el.scrollWidth > el.clientWidth && el.scrollLeft > 0)).toBe(true);
  expect(pinned.x).toBeCloseTo(right(viewport), 0);
  expect(right(pinned)).toBeLessThanOrEqual(action.x);
  expect(right(action)).toBeLessThanOrEqual(720);
  expect(await page.locator(".tab-bar").evaluate(el => el.scrollWidth)).toBe(720);

  await page.keyboard.press("Control+1");
  await expect(tabs.first()).toHaveAttribute("aria-selected", "true");
  await expect.poll(() => strip.evaluate(el => el.scrollLeft)).toBe(0);
  expect(await add.boundingBox()).toEqual(pinned);
  expect(await detach.boundingBox()).toEqual(action);
  await add.click();
  await expect(tabs).toHaveCount(9);
  await expect(tabs.last()).toHaveAttribute("aria-selected", "true");
  await expect(active).toBeInViewport({ ratio: 1 });
  expect(await add.boundingBox()).toEqual(pinned);
});
