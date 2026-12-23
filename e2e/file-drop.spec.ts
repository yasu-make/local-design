import { expect, test, type Page } from "@playwright/test";
import { addFrame, addNodes, createEmptyDocument, firstFrame } from "../src/core/document.js";
import { loadDocumentFile, saveDocumentFile } from "../src/core/io.js";
import { tempFile } from "../tests/helpers.js";

async function drop(page: Page, files: { name: string; content?: string }[]) {
  await page.evaluate(async files => {
    const target = document.querySelector(".frame-surface") ?? document.body;
    const { x, y } = target.getBoundingClientRect();
    const dataTransfer = new DataTransfer();
    for (const { name, content } of files) {
      const canvas = document.createElement("canvas");
      const mime = "image/" + name.split(".").pop();
      const data = content ?? (mime === "image/gif"
        ? Uint8Array.from(atob("R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=="), c => c.charCodeAt(0))
        : await new Promise<Blob>(resolve => canvas.toBlob(blob => resolve(blob!), mime)));
      dataTransfer.items.add(new File([data], name));
    }
    target.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer, clientX: x + 42, clientY: y + 36 }));
  }, files);
}

test("drop embeds images in order at the pointer and undoes a batch together", async ({ page }) => {
  const file = await tempFile("images.design.json");
  await saveDocumentFile(file, createEmptyDocument("Images"));
  await page.goto("/?lang=ja&file=" + encodeURIComponent(file));
  await expect(page.getByTestId("frame-surface")).toBeVisible();
  await drop(page, [{ name: "test.txt", content: "no" }]);
  await expect(page.getByTestId("error-text")).toHaveText("このファイルには対応していません");
  await drop(page, [{ name: "one.png" }]);
  const images = page.locator(".frame-surface image");
  await expect(images).toHaveCount(1);
  await drop(page, [
    { name: "two.jpeg" }, { name: "three.webp" },
    { name: "four.svg", content: '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>' },
    { name: "five.gif" },
  ]);
  await expect(images).toHaveCount(5);
  await page.getByTestId("save-button").click();
  await expect.poll(async () => firstFrame(await loadDocumentFile(file)).children).toMatchObject(
    ["png", "jpeg", "webp", "svg+xml", "gif"].map((type, i) => ({
      type: "image", x: 42 + Math.max(0, i - 1) * 10, y: 36 + Math.max(0, i - 1) * 10,
      src: expect.stringContaining("data:image/" + type + ";base64,"),
    })),
  );
  await page.getByTestId("undo-button").click();
  await expect(images).toHaveCount(1);
});

test("browser opens independent copies from home and canvas", async ({ page }) => {
  await page.goto("/?lang=ja");
  await expect(page.getByTestId("quick-game-icon-512")).toBeVisible();
  const file = { name: "one.design.json", content: JSON.stringify(createEmptyDocument("One")) };
  await drop(page, [file]);
  await expect(page.getByTestId("status-text")).toHaveText("コピーを開きました");
  const copy = new URL(page.url()).searchParams.get("file")!;
  expect((await loadDocumentFile(copy)).name).toBe("One");
  await drop(page, [{ ...file, content: "{}" }]);
  await expect(page.getByTestId("error-text")).toBeVisible();
  expect(new URL(page.url()).searchParams.get("file")).toBe(copy);
  await drop(page, [{ name: "one.png" }]);
  await expect(page.locator(".frame-surface image")).toHaveCount(1);
  await drop(page, [{ ...file, content: JSON.stringify(createEmptyDocument("Two")) }]);
  await expect.poll(() => new URL(page.url()).searchParams.get("file")).not.toBe(copy);
  expect(firstFrame(await loadDocumentFile(copy)).children).toMatchObject([{ type: "image" }]);
});

test("large frame mounts nearby controls and scrolls to a search result", async ({ page }) => {
  const file = await tempFile("layers.design.json");
  const second = addFrame(createEmptyDocument("Layers"), "Many");
  const { document, nodes } = addNodes(second.document, Array.from({ length: 150 }, (_, i) => ({
    type: "rect" as const, name: "Item " + i, x: i, y: i, width: 10, height: 10,
  })), second.frame.id);
  await saveDocumentFile(file, document);
  await page.goto("/?file=" + encodeURIComponent(file));
  await page.getByTestId("frame-switcher").click();
  await page.getByTestId("frame-tab-" + second.frame.id).click();
  await expect(page.locator(".layer")).toHaveCount(150);
  expect(await page.locator(".layer-type").count()).toBeLessThan(50);
  await page.getByTestId("find-layers").click();
  await page.getByTestId("layer-search").fill("Item 0");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("layer-name-" + nodes[0].id)).toBeInViewport();
});
