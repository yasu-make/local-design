import { expect, test, type Page } from "@playwright/test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { addNodes, createEmptyDocument, groupNodes } from "../src/core/document.js";
import { loadDocumentFile, saveDocumentFile } from "../src/core/io.js";
import { MCP, tempFile } from "../tests/helpers.js";

async function open(page: Page, grouped = false) {
  const file = await tempFile("workspace.design.json");
  const { nodes, document } = addNodes(createEmptyDocument("Work"), [
    { type: "rect", name: "Body", x: 40, y: 50, width: 60, height: 40, fill: "#f00000" },
    { type: "rect", name: "Tab", x: 200, y: 160, width: 60, height: 40, fill: "#00f000" },
  ]);
  const group = grouped ? groupNodes(document, nodes.map(node => node.id)) : undefined;
  await saveDocumentFile(file, group?.document ?? document);
  await page.goto("/?file=" + encodeURIComponent(file));
  await expect(page.getByTestId("frame-surface")).toBeVisible();
  return { file, first: nodes[0].id, second: nodes[1].id, groupId: group?.group.id };
}

test("smart guides snap to a sibling and Option bypasses them mid-drag", async ({ page }) => {
  const { first } = await open(page);
  const frame = (await page.getByTestId("frame-surface").boundingBox())!;
  await page.mouse.move(frame.x + 60, frame.y + 70);
  await page.mouse.down();
  await page.mouse.move(frame.x + 218, frame.y + 100);
  await expect(page.getByTestId("guide-x")).toHaveAttribute("x1", "200");
  await expect(page.getByTestId("measurement")).toContainText("X 200");
  await page.keyboard.down("Alt");
  await page.mouse.move(frame.x + 219, frame.y + 100);
  await expect(page.getByTestId("guide-x")).toHaveCount(0);
  await expect(page.getByTestId("measurement")).toContainText("X 199");
  await page.keyboard.up("Alt");
  await page.mouse.up();
  await expect(page.getByTestId("measurement")).toHaveCount(0);
  await expect(page.getByTestId("layer-" + first)).toHaveClass(/selected/);
});

test("search finds collapsed children, then bulk lock is a single undo", async ({ page }) => {
  const { first, second, groupId } = await open(page, true);
  const row = (id: string) => page.getByTestId("layer-" + id);
  await page.getByTestId("fold-" + groupId).click();
  await expect(row(first)).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+f");
  await page.getByTestId("layer-search").fill("body");
  await expect(row(first)).toBeVisible();
  await expect(row(second)).toHaveCount(0);
  await page.keyboard.press("Enter");
  await expect(row(first)).toHaveClass(/selected/);
  await row(second).locator(".layer-type").click({ modifiers: ["ControlOrMeta"] });
  await page.getByTestId("batch-lock").click();
  for (const id of [first, second]) await expect(row(id)).toHaveAttribute("data-locked", "true");
  await page.getByTestId("undo-button").click();
  for (const id of [first, second]) await expect(row(id)).toHaveAttribute("data-locked", "false");
});

test("MCP reads opt-in selection, edits the layer and the editor follows without reload", async ({ page }) => {
  const { file, first, second } = await open(page);
  const client = new Client({ name: "editor-test", version: "1" });
  const transport = new StdioClientTransport({
    command: process.execPath, args: ["--import", "tsx", MCP],
    env: { XDG_CONFIG_HOME: process.env.LOCAL_DESIGN_E2E_CONFIG_HOME! },
  });
  await client.connect(transport);
  try {
    const shared = async () => {
      const result = await client.callTool({ name: "get_editor_selection", arguments: { path: file } });
      return JSON.parse((result.content as { text: string }[])[0].text).windows;
    };
    await page.getByTestId("layer-" + first).locator(".layer-type").click();
    expect(await shared()).toEqual([]);
    await page.getByTestId("share-selection").click();
    await expect.poll(shared).toEqual([expect.objectContaining({ ids: [first], unsaved: false })]);
    await page.getByTestId("layer-" + second).locator(".layer-type").click();
    await expect.poll(shared).toEqual([expect.objectContaining({ ids: [second] })]);
    const result = await client.callTool({ name: "update_nodes", arguments: {
      path: file, updates: [{ id: first, patch: { name: "Updated body" } }],
    } });
    expect(result.isError, JSON.stringify(result.content)).toBeFalsy();
    await expect(page.getByTestId("change-review")).toContainText("Updated body");
    await page.getByTestId("locate-change").click();
    await expect(page.getByTestId("layer-" + first)).toHaveClass(/selected/);
    await page.getByTestId("share-selection").click();
    await expect.poll(shared).toEqual([]);
    await page.getByTestId("undo-button").click();
    await page.getByTestId("save-button").click();
    await expect(page.getByTestId("status-text")).toHaveText("Saved");
    expect((await loadDocumentFile(file)).pages[0].frames[0].children[0].name).toBe("Body");
  } finally {
    await client.close();
  }
});

test("a stale save cannot overwrite a change even before the file watcher fires", async ({ page }) => {
  const { file } = await open(page);
  await page.route("**/api/document", async route => {
    const disk = await loadDocumentFile(file);
    disk.name = "From disk";
    await saveDocumentFile(file, disk);
    await route.continue();
  });
  await page.getByTestId("save-button").click();
  await expect(page.getByTestId("conflict-reload")).toBeVisible();
  expect((await loadDocumentFile(file)).name).toBe("From disk");
});

test("home button and library use the same loaded app icon as the browser tab", async ({ page }) => {
  await open(page);
  const favicon = await page.locator('link[rel="icon"]').evaluate((link: HTMLLinkElement) => link.href);
  const home = page.getByTestId("home-button");
  await expect(home.locator("img")).toHaveJSProperty("src", favicon);
  await expect(home.locator("img")).toHaveJSProperty("naturalWidth", 1024);
  await home.click();
  const logo = page.getByRole("heading", { name: "local-design" }).locator("img");
  await expect(logo).toHaveJSProperty("src", favicon);
  await expect(logo).toHaveJSProperty("naturalWidth", 1024);
});

test("an invalid save response keeps edits dirty and retries with the original stamp", async ({ page }) => {
  const { file } = await open(page);
  const stamps: string[] = [];
  await page.route("**/api/document", async route => {
    const { baseStamp, path, document } = route.request().postDataJSON();
    stamps.push(baseStamp);
    await route.fulfill({ json: { path, revision: document.revision, textMetrics: {}, stamp: "invalid" } });
  });
  const name = page.getByTestId("frame-name");
  await name.fill("Still editing");
  await name.press("Enter");
  await page.getByTestId("save-button").click();
  await expect(page.getByTestId("error-text")).toContainText("Save failed");
  await expect(page.getByTestId("status-text")).toHaveText("Unsaved");
  await page.getByTestId("save-button").click();
  await expect.poll(() => stamps.length).toBeGreaterThanOrEqual(2);
  expect(stamps[0]).toMatch(/^[a-f0-9]{64}$/);
  expect(new Set(stamps).size).toBe(1);
  expect((await loadDocumentFile(file)).pages[0].frames[0].name).not.toBe("Still editing");
});

test("a malformed watch response cannot replace the live document", async ({ page }) => {
  const { file } = await open(page);
  const name = page.getByTestId("frame-name");
  const before = await name.inputValue();
  await page.route("**/api/document?*watch=1", async route => {
    await route.fulfill({ json: { path: file, document: await loadDocumentFile(file) } });
  });
  const disk = await loadDocumentFile(file);
  disk.pages[0].frames[0].name = "Changed";
  await saveDocumentFile(file, disk);
  await expect(page.getByTestId("error-text")).toContainText("Failed to load", { timeout: 10_000 });
  await expect(name).toHaveValue(before);
  await page.getByTestId("save-button").click();
  await expect(page.getByTestId("conflict-reload")).toBeVisible();
});

test("Keep mine needs a new decision after a second external edit", async ({ page }) => {
  const { file } = await open(page);
  const name = page.getByTestId("frame-name");
  await name.fill("Mine");
  await name.press("Enter");
  const disk = await loadDocumentFile(file);
  disk.name = "External";
  await saveDocumentFile(file, disk);
  const keep = page.getByTestId("conflict-keep");
  await expect(keep).toBeVisible({ timeout: 10_000 });
  disk.name = "External again";
  await saveDocumentFile(file, disk);
  const response = page.waitForResponse(res => res.request().method() === "PUT");
  await keep.click();
  expect((await response).status()).toBe(409);
  await expect(page.getByTestId("status-text")).toHaveText("Unsaved");
  await expect(keep).toBeVisible();
  expect((await loadDocumentFile(file)).name).toBe("External again");
  await keep.click();
  await expect(keep).toHaveCount(0);
  expect((await loadDocumentFile(file)).pages[0].frames[0].name).toBe("Mine");
});
