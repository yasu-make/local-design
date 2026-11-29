import { expect, test } from "@playwright/test";
import { mkdir, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { addNodes, createEmptyDocument } from "../src/core/document.js";
import { saveDocumentFile } from "../src/core/io.js";

const RED_PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

test("panel sets image fit/radius, group mask, and color adjust", async ({ page }) => {
  const dir = path.join(os.tmpdir(), `ld-e2e-comp-${Date.now()}-${Math.random().toString(16).slice(2)}`);
  await mkdir(dir, { recursive: true });
  const file = path.join(dir, "comp.design.json");
  const { document, nodes } = addNodes(createEmptyDocument("Comp"), [
    { type: "image", src: RED_PNG, x: 20, y: 20, width: 120, height: 80 },
    {
      type: "group",
      children: [
        { type: "rect", x: 200, y: 20, width: 100, height: 100, fill: "#ffffff" },
        { type: "rect", x: 200, y: 20, width: 100, height: 100, fill: "#ff0000" },
      ],
    },
  ]);
  await saveDocumentFile(file, document);
  const [image, group] = nodes;

  await page.goto(`/?file=${encodeURIComponent(file)}`);
  await page.getByTestId(`layer-${image.id}`).click();
  await page.getByTestId("prop-image-fit").selectOption("cover");
  await page.getByTestId("prop-image-radius").fill("12");
  await page.getByTestId("prop-adjust-saturation").fill("-1");

  await page.getByTestId(`layer-${group.id}`).click();
  await page.getByTestId("prop-mask").selectOption("alpha");
  await expect(page.locator("[data-testid='frame-surface'] mask")).toHaveCount(1);

  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByTestId("status-text")).toHaveText(/Saved/, { timeout: 10_000 });
  const saved = JSON.parse(await readFile(file, "utf8"));
  const [img, grp] = saved.pages[0].frames[0].children;
  expect(img.fit).toBe("cover");
  expect(img.cornerRadius).toBe(12);
  expect(img.adjust.saturation).toBe(-1);
  expect(grp.mask).toBe("alpha");
});
