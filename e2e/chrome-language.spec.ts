import { expect, test, type Page } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { addNodes, createEmptyDocument } from "../src/core/document.js";
import { saveDocumentFile } from "../src/core/io.js";

const JAPANESE = /[\u3040-\u30ff\u3400-\u9fff\uff66-\uff9f\u3000-\u303f]/;

async function japaneseInChrome(page: Page): Promise<string[]> {
  return page.evaluate((patternSource) => {
    const japanese = new RegExp(patternSource);
    const hits: string[] = [];
    const skip = (node: Node) =>
      node instanceof HTMLElement &&
      (node.dataset.docContent !== undefined || node.classList.contains("frame-surface"));

    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (node.nodeType === Node.ELEMENT_NODE && skip(node)) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      },
    });

    let current: Node | null;
    while ((current = walker.nextNode())) {
      if (current.nodeType === Node.TEXT_NODE) {
        const text = (current.textContent ?? "").trim();
        if (text && japanese.test(text)) hits.push(text);
        continue;
      }
      if (!(current instanceof HTMLElement)) continue;
      for (const attr of ["aria-label", "title", "placeholder", "alt", "data-tooltip"]) {
        const value = current.getAttribute(attr);
        if (value && japanese.test(value)) hits.push(`${attr}=${value}`);
      }
    }
    return hits;
  }, JAPANESE.source);
}

async function saveDoc(name: string) {
  const dir = path.join(os.tmpdir(), `ld-chrome-${Date.now()}-${Math.random().toString(16).slice(2)}`);
  await mkdir(dir, { recursive: true });
  const file = path.join(dir, name);
  return file;
}

test("start screen chrome has no Japanese", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Open", exact: true })).toBeVisible();
  expect(await japaneseInChrome(page)).toEqual([]);
});

test("editor chrome has no Japanese, including with Japanese document content", async ({ page }) => {
  const file = await saveDoc("chrome.design.json");
  const seeded = addNodes(createEmptyDocument("無題"), [
    { type: "rect", name: "矩形", x: 24, y: 24, width: 80, height: 48, fill: "#E03131" },
    { type: "text", name: "見出し", x: 24, y: 90, width: 200, height: 32, content: "こんにちは", fill: "#222222" },
  ]);
  seeded.document.pages[0].frames[0].name = "ポスター";
  await saveDocumentFile(file, seeded.document);

  await page.goto(`/?file=${encodeURIComponent(file)}`);
  await expect(page.getByTestId("frame-surface")).toBeVisible();
  await expect(page.getByRole("button", { name: "Select" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Layers" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Properties" })).toBeVisible();
  await expect(page.getByTestId(`layer-name-${seeded.nodes[0].id}`)).toHaveValue("矩形");
  expect(await japaneseInChrome(page)).toEqual([]);

  await page.getByTestId("export-button").click();
  await expect(page.getByTestId("export-dialog").getByRole("heading", { name: "Export" })).toBeVisible();
  expect(await japaneseInChrome(page)).toEqual([]);
});
