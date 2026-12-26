import { expect, test, type Page } from "@playwright/test";
import { addFrame, addNodes, createEmptyDocument, firstFrame, updateNodes } from "../src/core/document.js";
import { loadDocumentFile, saveDocumentFile } from "../src/core/io.js";
import { tempFile, TINY_RED_PNG } from "../tests/helpers.js";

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
  await expect.poll(async () => firstFrame(await loadDocumentFile(copy)).children).toMatchObject([{ type: "image" }]);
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

async function measureDrag(page: Page, operation: string) {
  const probe = await page.getByTestId("frame-surface").evaluateHandle(el => {
    const svg = el.querySelector("svg")!;
    const image = svg.querySelector("image");
    let replacements = 0;
    let clones = 0;
    const clone = window.structuredClone;
    window.structuredClone = (value, options) => {
      if (Array.isArray((value as { pages?: unknown })?.pages)) clones++;
      return clone(value, options);
    };
    let start = 0;
    const samples: number[] = [];
    const begin = () => { start = performance.now(); };
    window.addEventListener("pointermove", begin, true);
    const observer = new MutationObserver(records => {
      for (const record of records) {
        if (record.type === "childList" && record.target === svg) replacements++;
        if (record.type === "attributes" && start) {
          samples.push(performance.now() - start);
          start = 0;
        }
      }
    });
    observer.observe(svg, { subtree: true, childList: true, attributes: true });
    return () => {
      window.removeEventListener("pointermove", begin, true);
      observer.disconnect();
      window.structuredClone = clone;
      samples.sort((a, b) => a - b);
      return {
        replacements, clones, sameImage: image === el.querySelector("image"), updates: samples.length,
        meanMs: samples.reduce((sum, n) => sum + n, 0) / samples.length,
        p95Ms: samples[Math.floor(samples.length * 0.95)],
      };
    };
  });
  return async () => {
    const stats = await probe.evaluate(stop => stop());
    await probe.dispose();
    console.log(operation, stats);
    expect(stats).toMatchObject({ replacements: 0, clones: 0, sameImage: true });
    expect(stats.updates).toBeGreaterThan(10);
  };
}

test("large off-frame image edits preview without replacing the SVG or cloning the document", async ({ page }) => {
  const file = await tempFile("large-drop.design.json");
  await saveDocumentFile(file, createEmptyDocument({ frame: { width: 180, height: 200 } }));
  await page.goto("/?file=" + encodeURIComponent(file));
  const surface = page.getByTestId("frame-surface");
  const bytes = await surface.evaluate(async el => {
    const { right, top } = el.getBoundingClientRect();
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 640;
    const ctx = canvas.getContext("2d")!;
    const pixels = ctx.createImageData(640, 640);
    let seed = 123;
    for (let i = 0; i < pixels.data.length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      pixels.data[i] = i % 4 === 3 ? 255 : seed >>> 24;
    }
    ctx.putImageData(pixels, 0, 0);
    const png = await new Promise<Blob>(resolve => canvas.toBlob(blob => resolve(blob!)));
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File([png], "large.png", { type: "image/png" }));
    const clientX = right + 20, clientY = top + 40;
    document.elementFromPoint(clientX, clientY)!.dispatchEvent(new DragEvent("drop", {
      bubbles: true, cancelable: true, dataTransfer, clientX, clientY,
    }));
    return png.size;
  });
  expect(bytes).toBeGreaterThan(1_000_000);
  console.log("PNG bytes", bytes);
  const image = surface.locator("image");
  await expect(image).toHaveAttribute("href", /^blob:/);
  const url = (await image.getAttribute("href"))!;
  const group = surface.locator("g[data-node-id]");
  await expect(group).toHaveAttribute("transform", "translate(200 40)");
  await page.keyboard.press("Escape");
  const box = (await image.boundingBox())!;
  const x = box.x + 60, y = box.y + 50;
  await page.mouse.move(x, y);
  await page.mouse.down();
  const stopMove = await measureDrag(page, "move");
  for (const [dx, dy] of [[60, 30], [0, 60], [60, 90]]) {
    await page.mouse.move(x + dx, y + dy, { steps: 30 });
  }
  await expect(group).toHaveAttribute("transform", "translate(260 130)");
  await expect(page.getByTestId("prop-x")).toHaveValue("260");
  await stopMove();
  await page.mouse.up();
  await expect(image).toHaveAttribute("href", url);
  await page.getByTestId("save-button").click();
  await expect.poll(async () => {
    const node = firstFrame(await loadDocumentFile(file)).children[0];
    return node?.type === "image" && [node.x, node.y, node.src.startsWith("data:image/png;base64,"), node.src.length];
  }).toEqual([260, 130, true, 22 + Math.ceil(bytes / 3) * 4]);
  await page.getByTestId("undo-button").click();
  await expect(group).toHaveAttribute("transform", "translate(200 40)");
  await expect(image).toHaveAttribute("href", url);
  const undo = page.getByTestId("undo-button");
  for (const shift of [false, true]) {
    const corner = (await page.locator('[data-handle="se"]').boundingBox())!;
    const cx = corner.x + corner.width / 2, cy = corner.y + corner.height / 2;
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    if (shift) await page.keyboard.down("Shift");
    const stop = await measureDrag(page, shift ? "resize-shift" : "resize");
    await page.mouse.move(cx + 64, cy + 24, { steps: 40 });
    await expect(image).toHaveAttribute("width", "224");
    await expect(image).toHaveAttribute("height", shift ? "168" : "144");
    await stop();
    await page.mouse.up();
    if (shift) await page.keyboard.up("Shift");
    await expect(page.getByTestId("prop-w")).toHaveValue("224");
    await undo.click();
    await expect(image).toHaveAttribute("width", "160");
  }

  const rotate = (await page.locator('[data-handle="rotate"]').boundingBox())!;
  await page.mouse.move(rotate.x + rotate.width / 2, rotate.y + rotate.height / 2);
  await page.mouse.down();
  const stopRotate = await measureDrag(page, "rotate");
  await page.mouse.move(box.x + 162, box.y + 60, { steps: 40 });
  await expect(group).toHaveAttribute("transform", /rotate\(90 /);
  await stopRotate();
  await page.mouse.up();
  await expect(page.getByTestId("prop-rotation")).toHaveValue("90");
  await undo.click();
  await expect(group).toHaveAttribute("transform", "translate(200 40)");

  await page.evaluate(() => { Element.prototype.requestPointerLock = () => Promise.reject(); });
  for (const [field, dx, expected] of [
    ["x", 40, "240"], ["w", 40, "200"], ["opacity", -40, "60"], ["image-radius", 40, "40"],
  ] as const) {
    const input = page.getByTestId("prop-" + field);
    await input.scrollIntoViewIfNeeded();
    const pos = await input.evaluate((el: HTMLInputElement) => {
      const r = el.labels![0].getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    });
    const original = await input.inputValue();
    await page.mouse.move(pos.x, pos.y);
    await page.mouse.down();
    const stop = await measureDrag(page, "scrub-" + field);
    await page.mouse.move(pos.x + dx, pos.y, { steps: 20 });
    await expect(input).toHaveValue(expected);
    if (field === "opacity") await expect(group).toHaveAttribute("opacity", "0.6");
    if (field === "image-radius") await expect(group.locator("clipPath rect")).toHaveAttribute("rx", "40");
    await stop();
    await page.mouse.up();
    await expect(input).toHaveValue(expected);
    await undo.click();
    await expect(input).toHaveValue(original);
  }
  await expect(image).toHaveAttribute("href", url);
  await page.mouse.click(x, y);
  await page.keyboard.press("Delete");
  await expect(image).toHaveCount(0);
  expect(await page.evaluate(async url => {
    const img = new Image();
    img.src = url;
    return img.decode().then(() => true, () => false);
  }, url)).toBe(false);
});

test("embedded URLs are shared, then revoked on replacement and unmount, retained across tabs", async ({ page }) => {
  const file = await tempFile("embedded.design.json");
  const seeded = addNodes(createEmptyDocument("Embedded"), [0, 60].map(x => ({
    type: "image" as const, src: TINY_RED_PNG, x, y: 10, width: 50, height: 50,
  })));
  await saveDocumentFile(file, seeded.document);
  await page.goto("/?file=" + encodeURIComponent(file));
  const images = page.locator(".frame-surface image");
  await expect(images).toHaveCount(2);
  const revoked = await page.evaluateHandle(() => {
    const urls: string[] = [];
    const revoke = URL.revokeObjectURL;
    URL.revokeObjectURL = url => {
      urls.push(url);
      revoke(url);
    };
    return urls;
  });
  const first = (await images.first().getAttribute("href"))!;
  expect(first).toMatch(/^blob:/);
  await expect(images.last()).toHaveAttribute("href", first);
  const src = "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"/>');
  await saveDocumentFile(file, updateNodes(seeded.document, seeded.nodes.map(({ id }) => ({ id, patch: { src } }))));
  await expect.poll(() => revoked.jsonValue()).toContain(first);
  const second = (await images.first().getAttribute("href"))!;
  expect(second).toMatch(/^blob:/);
  await drop(page, [{ name: "new.design.json", content: JSON.stringify(seeded.document) }]);
  await expect(page.getByRole("tab")).toHaveCount(2);
  expect(await revoked.jsonValue()).not.toContain(second);
  const third = (await images.first().getAttribute("href"))!;
  expect(third).toMatch(/^blob:/);
  await page.getByTestId("home-button").click();
  await expect.poll(() => revoked.jsonValue()).toContain(third);
  await page.getByRole("tab").first().click();
  await expect(images.first()).toHaveAttribute("href", second);
  await page.keyboard.press("Control+w");
  await expect.poll(() => revoked.jsonValue()).toContain(second);
});
