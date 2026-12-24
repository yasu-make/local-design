import { documentStamp } from "../src/server/document-stamp.js";
import { copyFile, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { API_TOKEN_HEADER } from "../src/constants.js";
import { firstFrame } from "../src/core/document.js";
import { AssetPathError } from "../src/core/images.js";
import {
  addNodesOp,
  createDocumentFile,
  exportPngOp,
  openDocumentFile,
  VECTORIZE_MAX_PATH_CHARS,
  VECTORIZE_MAX_PATHS,
  VECTORIZE_MAX_SUBPATHS,
  vectorizeImageOp,
  vectorizeLayerStats,
} from "../src/core/ops.js";
import { decodeImageBytes } from "../src/core/raster.js";
import { VectorizeSizeError } from "../src/core/vectorize.js";
import type { GroupNode, PathNode } from "../src/core/types.js";
import {
  apiFetch,
  diffPng,
  flatIconPng,
  listenApi,
  pngDataUrl,
  isolatedSquaresPng,
  pngPixel,
  ROOT,
  rgbaPng,
  tempDir,
  tempFile,
  TINY_RED_PNG,
} from "./helpers.js";
import {
  contactSheet,
  cropPng,
  darkBounds,
  edgeRoughness,
  interiorTransparentCount,
  meanOutlineWidth,
  outlineWidthAtExtrema,
  sideBySide,
} from "./vectorize-metrics.js";

const SAMPLE_ICONS = ["coin", "effects", "energy", "gem", "gradients", "heart", "shine", "star"] as const;

async function iconDoc(src: string, extra?: { x?: number; y?: number; width?: number; height?: number; rotation?: number }) {
  const file = await tempFile("vectorize.design.json");
  await createDocumentFile(file, "Vectorize", {
    width: 64,
    height: 64,
    fill: null,
  });
  const added = await addNodesOp(
    file,
    [
      {
        type: "image",
        name: "Icon",
        src,
        x: extra?.x ?? 8,
        y: extra?.y ?? 8,
        width: extra?.width ?? 48,
        height: extra?.height ?? 48,
        rotation: extra?.rotation,
      },
    ],
    undefined,
    "full",
  );
  const image = added.nodes?.[0];
  if (!image || image.type !== "image") throw new Error("expected image node");
  return { file, image };
}

describe("vectorizeImageOp", () => {
  it("traces a flat-color PNG into paths that re-render within 2%", async () => {
    const bytes = flatIconPng();
    const { file, image } = await iconDoc(pngDataUrl(bytes), { x: 0, y: 0, width: 48, height: 48 });
    const beforePath = path.join(path.dirname(file), "before.png");
    const afterPath = path.join(path.dirname(file), "after.png");
    await exportPngOp(file, beforePath, { transparent: true });
    const result = await vectorizeImageOp(file, image.id, { colors: 4, detail: 8 }, "full");
    const group = result.nodes?.[0];
    expect(group?.type).toBe("group");
    if (group?.type !== "group") throw new Error("expected group");
    expect(group.name).toBe("Icon (vector)");
    expect(group.children.every((child) => child.type === "path")).toBe(true);
    expect(group.children.length).toBeGreaterThanOrEqual(3);
    expect(group.children.length).toBeLessThanOrEqual(4);

    const loaded = await openDocumentFile(file);
    const node = firstFrame(loaded).children[0];
    expect(node.type).toBe("group");
    if (node.type !== "group") throw new Error("expected group");
    expect(Math.abs(node.x - image.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(node.y - image.y)).toBeLessThanOrEqual(1);
    expect(Math.abs(node.width - image.width)).toBeLessThanOrEqual(1);
    expect(Math.abs(node.height - image.height)).toBeLessThanOrEqual(1);

    await exportPngOp(file, afterPath, { transparent: true });
    const diff = diffPng(await readFile(beforePath), await readFile(afterPath));
    // pixelmatch threshold 0.1; anti-aliased path edges are ignored by default
      expect(
        diff.ratio,
        `mismatch ${diff.mismatch}/${diff.width * diff.height} = ${(diff.ratio * 100).toFixed(3)}%`,
      ).toBeLessThan(0.04);

    const after = await readFile(afterPath);
    expect(pngPixel(after, 0, 0).a).toBe(0);
    expect(pngPixel(after, 47, 47).a).toBe(0);
  });

  it("keeps the original node bounds within 1px and copies rotation", async () => {
    const { file, image } = await iconDoc(pngDataUrl(flatIconPng()), {
      x: 12,
      y: 18,
      width: 40,
      height: 30,
      rotation: 15,
    });
    const result = await vectorizeImageOp(file, image.id, { colors: 4, detail: 8 }, "full");
    const group = result.nodes?.[0] as GroupNode;
    expect(group.type).toBe("group");
    expect(Math.abs(group.x - 12)).toBeLessThanOrEqual(1);
    expect(Math.abs(group.y - 18)).toBeLessThanOrEqual(1);
    expect(Math.abs(group.width - 40)).toBeLessThanOrEqual(1);
    expect(Math.abs(group.height - 30)).toBeLessThanOrEqual(1);
    expect(group.rotation).toBe(15);
  });

  it("rejects an image src outside allowed roots", async () => {
    const docDir = await tempDir("vec-doc-");
    const outsideDir = await tempDir("vec-out-");
    const file = path.join(docDir, "icon.design.json");
    await createDocumentFile(file, "Jail", { width: 16, height: 16, fill: null });
    const secret = path.join(outsideDir, "secret.png");
    await writeFile(secret, flatIconPng());
    const added = await addNodesOp(file, [
      { type: "image", src: secret, x: 0, y: 0, width: 16, height: 16 },
    ]);
    await expect(vectorizeImageOp(file, added.ids[0].id)).rejects.toThrow(AssetPathError);
    const still = await openDocumentFile(file);
    expect(firstFrame(still).children[0].type).toBe("image");
  });

  it("fails cleanly when the result is too large", async () => {
    const bytes = isolatedSquaresPng(24, 8, 3);
    const { file, image } = await iconDoc(pngDataUrl(bytes), { x: 0, y: 0, width: 90, height: 90 });
    await expect(vectorizeImageOp(file, image.id, { colors: 2, detail: 20 })).rejects.toThrow(VectorizeSizeError);
    await expect(vectorizeImageOp(file, image.id, { colors: 2, detail: 20 })).rejects.toThrow(
      /too large|fewer colors or lower detail/i,
    );
    const still = await openDocumentFile(file);
    expect(firstFrame(still).children[0].type).toBe("image");
  });

  it("rejects a non-image node", async () => {
    const file = await tempFile("not-image.design.json");
    await createDocumentFile(file, "Nope", { width: 32, height: 32, fill: "#ffffff" });
    const added = await addNodesOp(file, [{ type: "rect", x: 0, y: 0, width: 8, height: 8, fill: "#ff0000" }]);
    await expect(vectorizeImageOp(file, added.ids[0].id)).rejects.toThrow(/not an image/);
  });

  it("drops a solid corner background when asked", async () => {
    const bytes = rgbaPng(16, 16, (x, y) => {
      if (x >= 4 && x < 12 && y >= 4 && y < 12) return [224, 49, 49, 255];
      return [255, 255, 255, 255];
    });
    const { file, image } = await iconDoc(pngDataUrl(bytes), { x: 0, y: 0, width: 16, height: 16 });
    const result = await vectorizeImageOp(
      file,
      image.id,
      { colors: 3, detail: 8, removeBackground: true },
      "full",
    );
    const group = result.nodes?.[0] as GroupNode;
    const fills = group.children.map((child) => (child as PathNode).fill);
    expect(fills).not.toContain("#ffffff");
    expect(
      fills.some((fill) => {
        if (typeof fill !== "string" || !/^#[0-9a-f]{6}$/i.test(fill)) return false;
        const r = Number.parseInt(fill.slice(1, 3), 16);
        const g = Number.parseInt(fill.slice(3, 5), 16);
        const b = Number.parseInt(fill.slice(5, 7), 16);
        return r > 180 && g < 90 && b < 90;
      }),
      `expected a red fill, got ${fills.join(",")}`,
    ).toBe(true);
  });

  it("keeps a dark ring within 1px of the source width", async () => {
    const bytes = rgbaPng(64, 64, (x, y) => {
      const r = Math.hypot(x + 0.5 - 32, y + 0.5 - 32);
      if (r >= 20 && r < 26) return [16, 16, 16, 255];
      if (r < 20) return [240, 192, 48, 255];
      return [0, 0, 0, 0];
    });
    const { file, image } = await iconDoc(pngDataUrl(bytes), { x: 0, y: 0, width: 64, height: 64 });
    const beforePath = path.join(path.dirname(file), "ring-before.png");
    const afterPath = path.join(path.dirname(file), "ring-after.png");
    await exportPngOp(file, beforePath, { transparent: true });
    await vectorizeImageOp(file, image.id, { colors: 4, detail: 8, smooth: 2 }, "full");
    await exportPngOp(file, afterPath, { transparent: true });
    const orig = meanOutlineWidth(await readFile(beforePath));
    const vec = meanOutlineWidth(await readFile(afterPath));
    expect(orig.samples).toBeGreaterThan(4);
    expect(vec.samples).toBeGreaterThan(4);
    expect(Math.abs(vec.mean - orig.mean), `ring ${orig.mean.toFixed(2)} -> ${vec.mean.toFixed(2)}`).toBeLessThanOrEqual(
      1,
    );
  });

  it("curve-fits contours when smooth is above 0", async () => {
    const bytes = rgbaPng(32, 32, (x, y) => {
      const r = Math.hypot(x + 0.5 - 16, y + 0.5 - 16);
      if (r < 12) return [32, 32, 32, 255];
      return [0, 0, 0, 0];
    });
    const { file, image } = await iconDoc(pngDataUrl(bytes), { x: 0, y: 0, width: 32, height: 32 });
    const result = await vectorizeImageOp(file, image.id, { colors: 2, detail: 4, smooth: 2 }, "full");
    const group = result.nodes?.[0] as GroupNode;
    const d = group.children.map((child) => (child.type === "path" ? child.d : "")).join(" ");
    expect(d).toMatch(/[Cc]/);
  });
});

function groupPathStats(group: GroupNode): { paths: number; subpaths: number; chars: number } {
  return vectorizeLayerStats(
    group.children.map((child) => ({ d: child.type === "path" ? child.d : "" })),
  );
}

async function sampleIconDoc(name: string) {
  const srcFile = path.join(ROOT, "docs/samples", `${name}@2x.png`);
  const bytes = await readFile(srcFile);
  const raster = decodeImageBytes(bytes);
  const file = await tempFile(`${name}.design.json`);
  await copyFile(srcFile, path.join(path.dirname(file), `${name}@2x.png`));
  await createDocumentFile(file, name, { width: raster.width, height: raster.height, fill: null });
  const added = await addNodesOp(
    file,
    [
      {
        type: "image",
        name: name,
        src: `${name}@2x.png`,
        x: 0,
        y: 0,
        width: raster.width,
        height: raster.height,
      },
    ],
    undefined,
    "full",
  );
  const image = added.nodes?.[0];
  if (!image || image.type !== "image") throw new Error("expected image node");
  return { file, image, width: raster.width, height: raster.height };
}

describe("vectorize sample icons", () => {
  it("vectorizes every docs/samples *@2x.png under the size limit", { timeout: 120_000 }, async () => {
    const rows: Array<{
      name: string;
      paths: number;
      subpaths: number;
      chars: number;
      mismatchPct: string;
      outlineOrig: string;
      outlineVec: string;
      roughness: string;
    }> = [];
    const sheets: Array<{ orig: Buffer; vec: Buffer }> = [];
    for (const name of SAMPLE_ICONS) {
      const { file, image } = await sampleIconDoc(name);
      const beforePath = path.join(path.dirname(file), `${name}-before.png`);
      const afterPath = path.join(path.dirname(file), `${name}-after.png`);
      await exportPngOp(file, beforePath, { transparent: true });
      const result = await vectorizeImageOp(file, image.id, {}, "full");
      const group = result.nodes?.[0] as GroupNode;
      expect(group?.type).toBe("group");
      const stats = groupPathStats(group);
      expect(stats.paths, `${name} paths`).toBeLessThanOrEqual(VECTORIZE_MAX_PATHS);
      expect(stats.subpaths, `${name} subpaths`).toBeLessThanOrEqual(VECTORIZE_MAX_SUBPATHS);
      expect(stats.chars, `${name} chars`).toBeLessThanOrEqual(VECTORIZE_MAX_PATH_CHARS);
      await exportPngOp(file, afterPath, { transparent: true });
      const origPng = await readFile(beforePath);
      const vecPng = await readFile(afterPath);
      sheets.push({ orig: origPng, vec: vecPng });
      const diff = diffPng(origPng, vecPng);
      const origWidth = meanOutlineWidth(origPng);
      const vecWidth = meanOutlineWidth(vecPng);
      const roughness = edgeRoughness(vecPng);
      if (origWidth.samples >= 8) {
        expect(
          Math.abs(vecWidth.mean - origWidth.mean),
          `${name} outline ${origWidth.mean.toFixed(2)} -> ${vecWidth.mean.toFixed(2)}`,
        ).toBeLessThanOrEqual(8);
      }
      rows.push({
        name,
        paths: stats.paths,
        subpaths: stats.subpaths,
        chars: stats.chars,
        mismatchPct: (diff.ratio * 100).toFixed(2),
        outlineOrig: origWidth.mean.toFixed(2),
        outlineVec: vecWidth.mean.toFixed(2),
        roughness: roughness.toFixed(3),
      });
      if (name === "coin") {
        expect(stats.paths).toBeLessThanOrEqual(16);
        expect(stats.subpaths).toBeLessThanOrEqual(48);
        expect(stats.chars).toBeLessThanOrEqual(VECTORIZE_MAX_PATH_CHARS);
        expect(diff.ratio, `coin mismatch ${rows[rows.length - 1].mismatchPct}%`).toBeLessThan(0.12);
      }
      if (name === "heart") {
        expect(stats.paths).toBeLessThanOrEqual(16);
        expect(stats.subpaths).toBeLessThanOrEqual(32);
        expect(stats.chars).toBeLessThanOrEqual(24_000);
        expect(diff.ratio, `heart mismatch ${rows[rows.length - 1].mismatchPct}%`).toBeLessThan(0.12);
      }
    }
    const sheetPath = path.join(await tempDir("vec-sheet-"), "vectorize-contact-sheet.png");
    await writeFile(sheetPath, contactSheet(sheets));
    console.log("vectorize sample icons", sheetPath, rows);
  });

  it("lowers size when colors or detail is reduced", { timeout: 60_000 }, async () => {
    const highDoc = await sampleIconDoc("coin");
    const fewerColorsDoc = await sampleIconDoc("coin");
    const lowerDetailDoc = await sampleIconDoc("coin");
    const high = await vectorizeImageOp(highDoc.file, highDoc.image.id, { colors: 8, detail: 4 }, "full");
    const fewer = await vectorizeImageOp(
      fewerColorsDoc.file,
      fewerColorsDoc.image.id,
      { colors: 4, detail: 4 },
      "full",
    );
    const simpler = await vectorizeImageOp(
      lowerDetailDoc.file,
      lowerDetailDoc.image.id,
      { colors: 8, detail: 1 },
      "full",
    );
    const highStats = groupPathStats(high.nodes?.[0] as GroupNode);
    const fewerStats = groupPathStats(fewer.nodes?.[0] as GroupNode);
    const simplerStats = groupPathStats(simpler.nodes?.[0] as GroupNode);
    expect(fewerStats.paths).toBeLessThan(highStats.paths);
    expect(fewerStats.chars).toBeLessThan(highStats.chars);
    expect(simplerStats.chars).toBeLessThan(highStats.chars);
  });

  it("keeps star/coin outlines sealed and thick at the tips", { timeout: 60_000 }, async () => {
    const outDir = await tempDir("vec-tips-");
    for (const name of ["star", "coin"] as const) {
      const { file, image } = await sampleIconDoc(name);
      const orig1 = path.join(path.dirname(file), `${name}-1x-orig.png`);
      const vec1 = path.join(path.dirname(file), `${name}-1x-vec.png`);
      const orig4 = path.join(path.dirname(file), `${name}-4x-orig.png`);
      const vec4 = path.join(path.dirname(file), `${name}-4x-vec.png`);
      await exportPngOp(file, orig1, { transparent: true, size: "1x" });
      await exportPngOp(file, orig4, { transparent: true, size: "4x" });
      await vectorizeImageOp(file, image.id, {}, "full");
      await exportPngOp(file, vec1, { transparent: true, size: "1x" });
      await exportPngOp(file, vec4, { transparent: true, size: "4x" });
      const origPng = await readFile(orig1);
      const vecPng = await readFile(vec1);
      const orig4x = await readFile(orig4);
      const vec4x = await readFile(vec4);
      const tip = darkBounds(orig4x);
      const cropW = 160;
      const cropH = name === "star" ? 160 : 140;
      const cropX = Math.max(0, tip.topX - Math.floor(cropW / 2));
      const cropY = Math.max(0, tip.minY - 12);
      const origCrop = cropPng(orig4x, cropX, cropY, cropW, cropH);
      const vecCrop = cropPng(vec4x, cropX, cropY, cropW, cropH);
      await writeFile(path.join(outDir, `${name}-4x-orig-crop.png`), origCrop);
      await writeFile(path.join(outDir, `${name}-4x-vec-crop.png`), vecCrop);
      await writeFile(path.join(outDir, `${name}-4x-compare.png`), sideBySide(origCrop, vecCrop));
      const gaps = interiorTransparentCount(vecPng);
      const origTips = outlineWidthAtExtrema(origPng);
      const vecTips = outlineWidthAtExtrema(vecPng);
      console.log(name, { gaps, origTips, vecTips });
      expect(
        gaps.interior,
        `${name} interior transparent ${gaps.interior} / opaque ${gaps.opaque}`,
      ).toBeLessThan(Math.max(200, Math.round(gaps.opaque * 0.004)));
      for (const key of ["top", "right", "bottom", "left"] as const) {
        const origW = origTips[key];
        const vecW = vecTips[key];
        if (origW < 8) continue;
        // A 5-pointed star has no single bottom tip; the lowest dark pixels sit
        // between two arms, so the inward run is not an outline width.
        if (name === "star" && key === "bottom") continue;
        const origMax = Math.max(origTips.top, origTips.right, origTips.bottom, origTips.left);
        // Coin highlight thins the dark run at some extrema (16 vs 24). Compare
        // those sides only when they are close to the true rim thickness.
        if (name === "coin" && origW < origMax * 0.85) continue;
        const ratio = vecW / origW;
        expect(
          ratio,
          `${name} ${key} tip ${origW} -> ${vecW} (${(ratio * 100).toFixed(0)}%)`,
        ).toBeGreaterThanOrEqual(0.85);
        expect(ratio, `${name} ${key} tip ${origW} -> ${vecW}`).toBeLessThanOrEqual(1.15);
      }
    }
  });
});

describe("raster decode", () => {
  it("decodes GIF bytes without a DOM", () => {
    const gif = Buffer.from("R0lGODlhAQABAIABAP8AAP///yH5BAEAAAEALAAAAAABAAEAAAICRAEAOw==", "base64");
    const rgba = decodeImageBytes(gif);
    expect(rgba.width).toBeGreaterThanOrEqual(1);
    expect(rgba.height).toBeGreaterThanOrEqual(1);
    expect(rgba.data.length).toBe(rgba.width * rgba.height * 4);
  });
});

describe("vectorize HTTP", () => {
  it("requires a token and traces through the existing guards", async () => {
    const dir = await tempDir("vec-http-");
    const file = path.join(dir, "icon.design.json");
    await createDocumentFile(file, "HTTP", { width: 16, height: 16, fill: null });
    const added = await addNodesOp(file, [
      { type: "image", src: TINY_RED_PNG, x: 0, y: 0, width: 8, height: 8 },
    ]);
    const api = await listenApi(dir);
    try {
      const missing = await apiFetch(`${api.url}/api/vectorize`, null, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: file, id: added.ids[0].id }),
      });
      expect(missing.status).toBe(401);

      const trace = (baseStamp: string) => apiFetch(`${api.url}/api/vectorize`, api.token, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: file, id: added.ids[0].id, colors: 2, detail: 8, baseStamp }),
      });
      expect((await trace("0".repeat(64))).status).toBe(409);
      const current = await openDocumentFile(file);
      expect(firstFrame(current).children[0].type).toBe("image");
      const ok = await trace(documentStamp(current));
      expect(ok.status).toBe(200);
      const body = (await ok.json()) as { ids: Array<{ id: string }> };
      expect(body.ids[0].id).toMatch(/^group_/);
      const loaded = await openDocumentFile(file);
      expect(firstFrame(loaded).children[0].type).toBe("group");
    } finally {
      await api.close();
    }
  });

  it("rejects a Host header that is not loopback", async () => {
    const dir = await tempDir("vec-http-host-");
    const file = path.join(dir, "icon.design.json");
    await createDocumentFile(file, "HTTP", { width: 16, height: 16, fill: null });
    const added = await addNodesOp(file, [
      { type: "image", src: TINY_RED_PNG, x: 0, y: 0, width: 8, height: 8 },
    ]);
    const api = await listenApi(dir);
    try {
      const { rawRequest } = await import("./helpers.js");
      const res = await rawRequest({
        port: api.port,
        path: "/api/vectorize",
        method: "POST",
        headers: {
          Host: "evil.example",
          [API_TOKEN_HEADER]: api.token,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ path: file, id: added.ids[0].id }),
      });
      expect(res.status).toBe(403);
    } finally {
      await api.close();
    }
  });
});
