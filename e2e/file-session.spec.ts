import { documentStamp } from "../src/server/document-stamp.js";
import { expect, test, type Page } from "@playwright/test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { addNodes, createEmptyDocument } from "../src/core/document.js";
import { resolveRealPath } from "../src/core/paths.js";
import { saveDocumentFile } from "../src/core/io.js";
import type { DesignDocument } from "../src/core/types.js";
import { runCli } from "../tests/helpers.js";

async function tempDoc(name: string, doc: DesignDocument): Promise<string> {
  const dir = path.join(os.tmpdir(), `ld-e2e-session-${Date.now()}-${Math.random().toString(16).slice(2)}`);
  await mkdir(dir, { recursive: true });
  const file = path.join(dir, name);
  await saveDocumentFile(file, doc);
  return resolveRealPath(file);
}

function recentOf(...files: string[]) {
  return files.map((file) => ({ path: file, name: path.basename(file) }));
}

async function stubDocumentDialogs(
  page: Page,
  options: { newFile?: string; openFile?: string; recent: string[] },
): Promise<Array<{ template?: string }>> {
  const newRequests: Array<{ template?: string }> = [];
  const fulfill = async (file: string) => {
    const document = JSON.parse(await readFile(file, "utf8")) as DesignDocument;
    return {
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        status: "ok",
        path: file,
        document,
        stamp: documentStamp(document),
        recent: recentOf(...options.recent),
      }),
    };
  };

  if (options.newFile) {
    await page.route("**/api/document/new", async (route) => {
      newRequests.push(route.request().postDataJSON() as { template?: string });
      await route.fulfill(await fulfill(options.newFile!));
    });
  }
  if (options.openFile) {
    await page.route("**/api/document/open", async (route) => {
      await route.fulfill(await fulfill(options.openFile!));
    });
  }
  await page.route("**/api/document/open-recent", async (route) => {
    const body = route.request().postDataJSON() as { path?: string };
    const file = typeof body.path === "string" ? body.path : "";
    await route.fulfill(await fulfill(file));
  });
  return newRequests;
}

async function drawRect(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Rectangle" }).click();
  const frame = page.getByTestId("frame-surface");
  const box = await frame.boundingBox();
  if (!box) throw new Error("frame bounding box missing");
  await page.mouse.move(box.x + 40, box.y + 40);
  await page.mouse.down();
  await page.mouse.move(box.x + 140, box.y + 110);
  await page.mouse.up();
}

test("new, open, recent, SSE after switch, and add frame", async ({ page }) => {
  const blank = createEmptyDocument("Blank");
  const fileA = await tempDoc("blank.design.json", blank);
  const marked = addNodes(createEmptyDocument("Other"), [
    { type: "rect", name: "Marker", x: 20, y: 20, width: 40, height: 30, fill: "#1971C2" },
  ]);
  const fileB = await tempDoc("other.design.json", marked.document);

  const newRequests = await stubDocumentDialogs(page, {
    newFile: fileA,
    openFile: fileB,
    recent: [fileA, fileB],
  });

  await page.goto("/");
  await page.getByTestId("new-button").click();
  await page.getByTestId("template-cancel").click();
  await expect(page.getByTestId("template-picker")).toHaveCount(0);
  expect(newRequests).toEqual([]);
  await page.getByTestId("new-button").click();
  await page.getByTestId("template-blank").click();
  await expect(page.getByTestId("frame-surface")).toBeVisible();
  await expect(page.getByTestId("file-name")).toHaveText("blank.design.json");
  await expect(page.getByRole("tab")).toHaveCount(1);
  await expect(page.getByTestId("file-name")).toHaveAttribute("title", fileA);
  await expect(page.locator('[data-testid="layer-panel"] .layer')).toHaveCount(0);
  expect(newRequests).toEqual([{ template: "blank" }]);

  await drawRect(page);
  await expect(page.locator("[data-testid^='layer-rect_']")).toHaveCount(1);
  await expect(page.getByTestId("status-text")).toHaveText(/Saved/, { timeout: 10_000 });
  const savedA = JSON.parse(await readFile(fileA, "utf8")) as DesignDocument;
  expect(savedA.pages[0].frames[0].children[0]?.type).toBe("rect");

  await page.getByTestId("open-button").click();
  await expect(page.getByTestId("file-name")).toHaveText("other.design.json");
  await expect(page.getByRole("tab")).toHaveCount(2);
  await expect.poll(() => new URL(page.url()).searchParams.get("file")).toBe(fileB);
  await expect(page.locator('[data-testid="layer-panel"] input[value="Marker"]')).toBeVisible();

  await runCli([
    "add-node",
    fileB,
    "--type",
    "ellipse",
    "--name",
    "External ellipse",
    "--x",
    "80",
    "--y",
    "20",
    "--width",
    "36",
    "--height",
    "36",
    "--fill",
    "#E03131",
  ]);
  await expect(page.locator('[data-testid="layer-panel"] input[value="External ellipse"]')).toBeVisible({
    timeout: 10_000,
  });

  await page.getByTestId("file-name").click();
  await page.locator('[data-testid="recent-item"][data-recent-path]').filter({ hasText: "blank.design.json" }).click();
  await expect(page.getByTestId("file-name")).toHaveText("blank.design.json");
  await expect.poll(() => new URL(page.url()).searchParams.get("file")).toBe(fileA);
  await expect(page.locator("[data-testid^='layer-rect_']")).toHaveCount(1);

  await expect(page.getByRole("tab")).toHaveCount(2);
  await expect(page.getByTestId("undo-button")).toBeEnabled();
  await page.getByTestId("add-frame").click();
  await expect(page.getByTestId("frame-switcher")).toContainText("Frame 2");
  await page.getByTestId("frame-switcher").click();
  await expect(page.getByTestId("frame-list")).toContainText("Frame 2");
  await expect(page.locator(".frame-tab")).toHaveCount(2);
});

test("?file= outside the workspace points to Open", async ({ page }) => {
  const dir = await mkdtemp(path.join(os.homedir(), ".ld-e2e-outside-"));
  try {
    expect(path.relative(os.tmpdir(), dir).startsWith("..")).toBe(true);
    const file = path.join(dir, "outside.design.json");
    await saveDocumentFile(file, createEmptyDocument("Outside"));
    await page.goto(`/?file=${encodeURIComponent(file)}`);
    await expect(page.getByTestId("error-text")).toHaveText("This file is outside the workspace. Use Open to load it.");
    await expect(page.getByTestId("open-button")).toBeVisible();
    await expect(page.getByTestId("new-button")).toBeVisible();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a file that is not a design document shows a short error without its path", async ({ page }) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "ld-e2e-unopenable-"));
  try {
    const wrongExtension = path.join(dir, "notes.json");
    await saveDocumentFile(wrongExtension, createEmptyDocument("Notes"));
    const broken = path.join(dir, "broken.design.json");
    await writeFile(broken, "{ not json");
    const invalid = path.join(dir, "invalid.design.json");
    await writeFile(invalid, JSON.stringify({ version: 1 }));
    for (const file of [wrongExtension, broken, invalid]) {
      await page.goto(`/?file=${encodeURIComponent(file)}`);
      await expect(page.getByTestId("error-text")).toHaveText("Can't open this file. Use a .design.json file.");
      await expect(page.getByTestId("open-button")).toBeVisible();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
