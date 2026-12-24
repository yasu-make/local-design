import { expect, test } from "@playwright/test";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { addNodes, createEmptyDocument, firstFrame } from "../src/core/document.js";
import { saveDocumentFile } from "../src/core/io.js";
import { tempFile, TINY_RED_PNG_BYTES } from "../tests/helpers.js";

test("only an explicitly approved external image is requested, without editor credentials", async ({ page, context }) => {
  const file = await tempFile("privacy.design.json");
  await writeFile(path.join(path.dirname(file), "red.png"), TINY_RED_PNG_BYTES);
  const urls = ["https://images.invalid/a.png", "https://images.invalid/b.png", "http://images.invalid/c.png", "red.png"];
  const seeded = addNodes(createEmptyDocument("Privacy"), urls.map((src, i) => ({
    type: "image" as const, src, x: i * 50, y: 40, width: 40, height: 40,
  })));
  await saveDocumentFile(file, seeded.document);
  const requests: string[] = [];
  await context.route("**://images.invalid/**", async route => {
    const request = route.request();
    requests.push(request.url());
    for (const key of ["referer", "cookie", "x-local-design-token", "x-desktop-session"]) {
      expect(await request.headerValue(key)).toBeNull();
    }
    await route.fulfill({ contentType: "image/png", body: TINY_RED_PNG_BYTES, headers: { "access-control-allow-origin": "*" } });
  });
  await page.goto("/?file=" + encodeURIComponent(file));
  const images = page.getByTestId("frame-surface").locator("image");
  await expect(images).toHaveCount(1);
  await expect(images.first()).toHaveAttribute("href", /^\/api\/asset\?/);
  await page.getByText("External images (3)").click();
  const buttons = page.getByTestId("remote-preview");
  await expect(buttons).toHaveCount(2);
  expect(requests).toEqual([]);
  await buttons.first().click();
  await expect(buttons.first()).toContainText("Preview loaded");
  await expect(images.first()).toHaveAttribute("href", /^blob:/);
  await page.reload();
  await expect(images).toHaveCount(1);
  expect(requests).toEqual([urls[0]]);
});

test("invalid data stays out of the DOM and embedded SVG remains an image inside the blob", async ({ page }) => {
  const file = await tempFile("embedded-privacy.design.json");
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 20">' +
    '<script>/* inert marker */</script><rect width="40" height="20" fill="red"/></svg>';
  const sources = [
    "data:text/html,%3Cp%3Einvalid%3C%2Fp%3E",
    "data:image/png;base64,%%%",
    "data:image/png;base64," + Buffer.from(svg).toString("base64"),
    "data:image/jpeg;base64," + TINY_RED_PNG_BYTES.toString("base64"),
    "data:image/svg+xml,%3Chtml%2F%3E",
    "data:image/png;base64",
    "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg),
  ];
  const seeded = addNodes(createEmptyDocument("Data"), sources.map((src, i) => ({
    type: "image" as const, src, x: 50 * i, y: 50, width: 40, height: 20,
  })));
  const id = 'label " & <special> [a].#';
  firstFrame(seeded.document).children.at(-1)!.id = id;
  await saveDocumentFile(file, seeded.document);
  await page.addInitScript(() => {
    const create = URL.createObjectURL;
    const blobs = new Map<string, Blob>();
    Object.assign(window, { blobs });
    URL.createObjectURL = object => {
      const url = create(object);
      if (object instanceof Blob) blobs.set(url, object);
      return url;
    };
  });
  const response = await page.goto("/?file=" + encodeURIComponent(file));
  expect(response!.headers()["content-security-policy"]).toContain("img-src 'self' data: blob:");
  const surface = page.getByTestId("frame-surface");
  const image = surface.locator("image");
  await expect(image).toHaveCount(1);
  await expect(image).toHaveAttribute("href", /^blob:/);
  await expect(surface.locator("script, special")).toHaveCount(0);
  const group = surface.locator("g[data-node-id]").last();
  await expect(group).toHaveAttribute("data-node-id", id);
  const preview = await image.evaluate(async el => {
    const { blobs } = window as typeof window & { blobs: Map<string, Blob> };
    const blob = blobs.get(el.getAttribute("href")!)!;
    const xml = new DOMParser().parseFromString(await blob.text(), "image/svg+xml");
    return Array.from(xml.querySelectorAll("*"), node => node.localName);
  });
  expect(preview).toEqual(["svg", "image"]);
  const pixel = await image.evaluate(async el => {
    const img = new Image();
    img.src = el.getAttribute("href")!;
    await img.decode();
    const ctx = document.createElement("canvas").getContext("2d")!;
    ctx.drawImage(img, 0, 0, 40, 20);
    return Array.from(ctx.getImageData(20, 10, 1, 1).data);
  });
  expect(pixel).toEqual([255, 0, 0, 255]);
  const box = (await image.boundingBox())!;
  await page.mouse.move(box.x + 20, box.y + 10);
  await page.mouse.down();
  await page.mouse.move(box.x + 40, box.y + 40);
  await expect(group).toHaveAttribute("transform", "translate(320 80)");
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(group).toHaveAttribute("transform", "translate(300 50)");
});
