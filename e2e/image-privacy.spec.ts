import { expect, test } from "@playwright/test";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { addNodes, createEmptyDocument } from "../src/core/document.js";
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
