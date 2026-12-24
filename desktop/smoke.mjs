import { realpathSync } from "node:fs";
import { _electron as electron, expect } from "@playwright/test";
import { mkdtemp, copyFile, rm, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const dir = await mkdtemp(path.join(os.tmpdir(), "local-design-smoke-"));
const file = path.join(dir, "日本語 & icon.design.json");
await copyFile("fixtures/render.design.json", file);
const binaries = {
  win32: "Local Design.exe",
  darwin: "Local Design.app/Contents/MacOS/Local Design",
  linux: "Local Design",
};
const executablePath = process.argv.includes("--packaged")
  ? path.resolve("artifacts", `Local Design-${process.platform}-${process.arch}`, binaries[process.platform])
  : undefined;
const application = await electron.launch({
  executablePath,
  args: [...(executablePath ? [] : ["desktop/main.mjs"]), "--user-data-dir=" + dir, file],
  env: { ...process.env, XDG_CONFIG_HOME: dir },
  timeout: 15000,
});
try {
  const page = await application.firstWindow({ timeout: 15000 });
  page.on("pageerror", error => console.error(error));
  await expect(page.getByTestId("frame-surface")).toBeVisible();
  expect((await fetch(page.url())).status).toBe(403);
  expect(await page.evaluate(() => [typeof globalThis.require, typeof globalThis.process, typeof globalThis.openDroppedDesign]))
    .toEqual(["undefined", "undefined", "function"]);
  const embedded = page.locator(".frame-surface image");
  await expect(embedded).toHaveAttribute("href", /^blob:/);
  await embedded.evaluate(async el => {
    const image = new el.ownerDocument.defaultView.Image();
    image.src = el.getAttribute("href");
    await image.decode();
  });
  await page.keyboard.press("ControlOrMeta+f");
  await page.getByTestId("layer-search").fill("Red rectangle");
  await expect(page.getByTestId("layer-rect_red")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByTestId("layer-rect_red").locator(".layer-type").click();
  const { editorSelections } = await import("../dist/server/editor-selection.js");
  const windows = () => editorSelections(file, path.join(dir, "local-design", "recent.json"));
  await page.getByTestId("share-selection").click();
  await expect.poll(windows).toEqual([expect.objectContaining({ ids: ["rect_red"] })]);
  await page.getByTestId("share-selection").click();
  await expect.poll(windows).toEqual([]);
  const before = await readFile(file, "utf8");
  await page.getByTestId("tool-rect").click();
  const box = await page.getByTestId("frame-surface").boundingBox();
  await page.mouse.move(box.x + 35, box.y + 35);
  await page.mouse.down();
  await page.mouse.move(box.x + 100, box.y + 100);
  await page.mouse.up();
  await page.getByTestId("save-button").click();
  await expect.poll(() => readFile(file, "utf8")).not.toBe(before);
  await page.getByTestId("home-button").click();
  await expect(page.getByTestId("recent-item").locator("img")).toBeVisible();
  await page.getByRole("searchbox").fill("日本語");
  await page.getByRole("searchbox").press("Enter");
  await expect(page.getByTestId("undo-button")).toBeEnabled();
  await page.keyboard.press("ControlOrMeta+z");
  await page.getByTestId("save-button").click();
  await expect(page.getByTestId("redo-button")).toBeEnabled();
  await expect(page.getByTestId("status-text")).toHaveText(/^(Saved|保存済み)$/);
  await expect(page).not.toHaveTitle(/^•/);
  const created = path.join(dir, "new.design.json");
  await application.evaluate(({ dialog }, target) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: target });
  }, created);
  await page.getByTestId("home-button").click();
  await page.getByTestId("quick-game-icon-512").click();
  await expect(page.getByTestId("file-name")).toContainText("new.design.json");
  expect(JSON.parse(await readFile(created, "utf8")).pages[0].frames[0]).toMatchObject({ width: 512, height: 512 });
  // Use a disk-backed File. A File constructed by page JS has no native path.
  const dropped = path.join(dir, "drop.design.json");
  await copyFile(file, dropped);
  await page.locator("body").evaluate(body => {
    const input = body.ownerDocument.createElement("input");
    input.type = "file";
    input.id = "disk-file";
    body.append(input);
  });
  await page.locator("#disk-file").setInputFiles(dropped);
  const checked = page.waitForResponse(response => response.url().endsWith("/api/warnings") &&
    response.request().postDataJSON().path === realpathSync.native(dropped));
  await page.locator("#disk-file").evaluate(input => {
    const { DataTransfer, DragEvent } = input.ownerDocument.defaultView;
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(input.files[0]);
    input.dispatchEvent(new DragEvent("drop", { bubbles: true, dataTransfer }));
  });
  await expect(page.getByTestId("file-name")).toContainText("drop.design.json");
  expect(new URL(page.url()).searchParams.get("file")).toBe(realpathSync.native(dropped));
  expect((await checked).status()).toBe(200);
  console.log("Desktop smoke passed");
} finally {
  // No native confirmation dialog should block cleanup after a failed assertion.
  await application.evaluate(({ dialog }) => { dialog.showMessageBoxSync = () => 1; });
  await application.close();
  await rm(dir, { recursive: true, force: true });
}
