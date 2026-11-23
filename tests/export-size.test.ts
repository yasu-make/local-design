import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { addNodes, createEmptyDocument, firstFrame } from "../src/core/document.js";
import { exportAllFrames } from "../src/core/export-batch.js";
import { ExportSizeError, parseExportSize, resolveExportSize } from "../src/core/export-size.js";
import { ExportCollisionError } from "../src/core/export-write.js";
import { saveDocumentFile } from "../src/core/io.js";
import { exportPngOp } from "../src/core/ops.js";
import { exportFramePng } from "../src/core/png.js";
import type { NativeDialogResult, NativeDialogRunner } from "../src/server/export-destination.js";
import { apiFetch, listenApi, pngPixel, readPngSize, runCli, tempDir } from "./helpers.js";

function iconDoc(width = 128, height = 96) {
  return addNodes(createEmptyDocument({ name: "Icon", frame: { name: "coin", width, height, fill: "#ffffff" } }), [
    { type: "ellipse", x: 44, y: 28, width: 40, height: 40, fill: "#e03131" },
  ]).document;
}

function opaqueBounds(png: Buffer): { x: number; y: number; width: number; height: number } {
  const { width, height } = readPngSize(png);
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (pngPixel(png, x, y).a < 32) continue;
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
  }
  return { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
}

function stubDialog(result: NativeDialogResult): NativeDialogRunner {
  return async () => result;
}

describe("export size specs", () => {
  it("parses Figma-style specs and rejects invalid ones", () => {
    expect(parseExportSize(" 2X ").spec).toBe("2x");
    expect(parseExportSize("0.5x").spec).toBe("0.5x");
    expect(parseExportSize("64 w").spec).toBe("64w");
    expect(parseExportSize("128H").spec).toBe("128h");
    for (const raw of ["64", "0x", "-5w", "abc"]) {
      expect(() => parseExportSize(raw)).toThrow(ExportSizeError);
    }
  });

  it("keeps uniform scale and rounds only the unspecified canvas side", () => {
    expect(resolveExportSize("64w", 128, 96)).toMatchObject({ width: 64, height: 48, scale: 0.5, spec: "64w" });
    expect(resolveExportSize("128h", 128, 96)).toMatchObject({
      width: 171,
      height: 128,
      scale: 128 / 96,
      spec: "128h",
    });
    expect(resolveExportSize("2x", 128, 96)).toMatchObject({ width: 256, height: 192, scale: 2, spec: "2x" });
    expect(resolveExportSize("64w", 100, 80)).toMatchObject({ width: 64, height: 51, scale: 0.64, spec: "64w" });
  });

  it("writes PNG IHDR dimensions for 64w, 128h, and 2x", () => {
    const frame = firstFrame(iconDoc());
    expect(readPngSize(exportFramePng(frame, { size: "64w" }))).toEqual({ width: 64, height: 48 });
    expect(readPngSize(exportFramePng(frame, { size: "128h" }))).toEqual({ width: 171, height: 128 });
    expect(readPngSize(exportFramePng(frame, { size: "2x" }))).toEqual({ width: 256, height: 192 });
  });

  it("does not distort a circle when using a width size", () => {
    const doc = addNodes(
      createEmptyDocument({ frame: { width: 100, height: 80, fill: null } }),
      [{ type: "ellipse", x: 30, y: 20, width: 40, height: 40, fill: "#111111" }],
    ).document;
    const frame = firstFrame(doc);
    const png = exportFramePng(frame, { size: "64w", transparent: true });
    expect(readPngSize(png)).toEqual({ width: 64, height: 51 });
    const sameScale = exportFramePng(frame, { size: "0.64x", transparent: true });
    expect(png.equals(sameScale)).toBe(true);
    const bounds = opaqueBounds(png);
    expect(Math.abs(bounds.width - bounds.height)).toBeLessThanOrEqual(1);
  });
});

describe("batch export sizes", () => {
  it("writes name@1x.png and name@64w.png, one SVG, and errors on duplicate names", async () => {
    const doc = iconDoc();
    const dir = await tempDir("ld-size-batch-");
    const result = await exportAllFrames(doc, {
      outDir: dir,
      formats: ["png", "svg"],
      sizes: ["1x", "64w"],
    });
    const names = result.files.map((file) => path.basename(file.outPath)).sort();
    expect(names).toEqual(["coin@1x.png", "coin@1x.svg", "coin@64w.png"].sort());
    expect(readPngSize(await readFile(path.join(dir, "coin@64w.png")))).toEqual({ width: 64, height: 48 });
    expect(readPngSize(await readFile(path.join(dir, "coin@1x.png")))).toEqual({ width: 128, height: 96 });

    await expect(
      exportAllFrames(doc, {
        outDir: dir,
        sizes: ["1x", "64w"],
        pattern: "{name}.{ext}",
        overwrite: true,
      }),
    ).rejects.toThrow(ExportCollisionError);
  });
});

describe("CLI and HTTP size export", () => {
  it("exports 64w / 128h / 2x from the CLI", async () => {
    const dir = await tempDir("ld-size-cli-");
    const file = path.join(dir, "icon.design.json");
    await saveDocumentFile(file, iconDoc());
    const out = path.join(dir, "out.png");
    const r = JSON.parse((await runCli(["export-png", file, "--out", out, "--size", "64w"])).stdout) as {
      width: number;
      height: number;
      scale: number;
      size: string;
    };
    expect(r).toMatchObject({ width: 64, height: 48, scale: 0.5, size: "64w" });
    expect(readPngSize(await readFile(out))).toEqual({ width: 64, height: 48 });

    const h = JSON.parse(
      (await runCli(["export-png", file, "--out", path.join(dir, "h.png"), "--size", "128h"])).stdout,
    ) as { width: number; height: number };
    expect(h).toMatchObject({ width: 171, height: 128, scale: 128 / 96, size: "128h" });
    expect(readPngSize(await readFile(path.join(dir, "h.png")))).toEqual({ width: 171, height: 128 });

    await expect(runCli(["export-png", file, "--out", out, "--size", "64"])).rejects.toThrow(/Invalid export size/);
    await expect(runCli(["export-png", file, "--out", out, "--scale", "2"])).rejects.toThrow(/uses --size/);
    await expect(runCli(["export-all", file, "--out-dir", dir, "--scales", "1,2"])).rejects.toThrow(/uses --sizes/);
  });

  it("exports through HTTP with a dialog handle and rejects raw paths", async () => {
    const dir = await tempDir("ld-size-http-");
    const file = path.join(dir, "icon.design.json");
    await saveDocumentFile(file, iconDoc());
    const dest = path.join(dir, "http.png");
    const evil = path.join(dir, "evil.png");
    const api = await listenApi(dir, {
      dialogRunner: stubDialog({ status: "ok", path: dest, existed: false }),
    });
    try {
      const chosen = await apiFetch(`${api.url}/api/export/choose-file`, api.token, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: file, defaultName: "http.png" }),
      });
      expect(chosen.status).toBe(200);
      const body = (await chosen.json()) as { handle: string };
      expect(body.handle).toBeTruthy();

      const raw = await apiFetch(`${api.url}/api/export/png`, api.token, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: file, outPath: evil, size: "64w" }),
      });
      expect(raw.status).toBe(400);
      await expect(readFile(evil)).rejects.toThrow();

      const exported = await apiFetch(`${api.url}/api/export/png`, api.token, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: file, handle: body.handle, outPath: evil, size: "64w" }),
      });
      expect(exported.status).toBe(200);
      const result = (await exported.json()) as { width: number; height: number; scale: number; size: string };
      expect(result).toMatchObject({ width: 64, height: 48, scale: 0.5, size: "64w" });
      expect(readPngSize(await readFile(dest))).toEqual({ width: 64, height: 48 });
      await expect(readFile(evil)).rejects.toThrow();

      const preview = await apiFetch(`${api.url}/api/export/preview`, api.token, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: file, size: "128h" }),
      });
      expect(preview.status).toBe(200);
      expect(preview.headers.get("content-type")).toMatch(/image\/png/);
      expect(preview.headers.get("x-export-width")).toBe("171");
      expect(preview.headers.get("x-export-height")).toBe("128");
      const previewPng = Buffer.from(await preview.arrayBuffer());
      expect(readPngSize(previewPng)).toEqual({ width: 171, height: 128 });

      const folder = path.join(dir, "picked");
      await mkdir(folder, { recursive: true });
      const outside = await tempDir("ld-size-outside-");
      const outsideDest = path.join(outside, "outside.png");
      const batchApi = await listenApi(dir, {
        dialogRunner: async (request) =>
          request.kind === "choose-folder"
            ? { status: "ok", path: folder, existed: true }
            : { status: "ok", path: outsideDest, existed: false },
      });
      try {
        const chosenFolder = await apiFetch(`${batchApi.url}/api/export/choose-folder`, batchApi.token, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ path: file }),
        });
        const folderBody = (await chosenFolder.json()) as { handle: string };
        const rawAll = await apiFetch(`${batchApi.url}/api/export/all`, batchApi.token, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ path: file, outDir: outside, sizes: ["64w"] }),
        });
        expect(rawAll.status).toBe(400);

        const batch = await apiFetch(`${batchApi.url}/api/export/all`, batchApi.token, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            path: file,
            handle: folderBody.handle,
            outDir: outside,
            formats: ["png"],
            sizes: ["64w"],
            pattern: "{name}@{size}.{ext}",
          }),
        });
        expect(batch.status).toBe(200);
        expect(readPngSize(await readFile(path.join(folder, "coin@64w.png")))).toEqual({ width: 64, height: 48 });
        await expect(readFile(path.join(outside, "coin@64w.png"))).rejects.toThrow();

        const escaped = await apiFetch(`${batchApi.url}/api/export/all`, batchApi.token, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            path: file,
            handle: folderBody.handle,
            formats: ["png"],
            sizes: ["1x"],
            pattern: "../escaped.{ext}",
            overwrite: true,
          }),
        });
        expect(escaped.status).toBe(400);

        const wrongKind = await apiFetch(`${batchApi.url}/api/export/png`, batchApi.token, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ path: file, handle: folderBody.handle, size: "1x" }),
        });
        expect(wrongKind.status).toBe(400);

        const chosenOutside = await apiFetch(`${batchApi.url}/api/export/choose-file`, batchApi.token, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ path: file, defaultName: "outside.png" }),
        });
        const outsideBody = (await chosenOutside.json()) as { handle: string };
        const exportedOutside = await apiFetch(`${batchApi.url}/api/export/png`, batchApi.token, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ path: file, handle: outsideBody.handle, size: "64w" }),
        });
        expect(exportedOutside.status).toBe(200);
        expect(readPngSize(await readFile(outsideDest))).toEqual({ width: 64, height: 48 });
      } finally {
        await batchApi.close();
      }
    } finally {
      await api.close();
    }
  });
});

describe("export destination dialog", () => {
  it("returns cancel and unsupported without storing a handle", async () => {
    const dir = await tempDir("ld-dialog-cancel-");
    const file = path.join(dir, "icon.design.json");
    await saveDocumentFile(file, iconDoc());
    const cancelApi = await listenApi(dir, { dialogRunner: stubDialog({ status: "cancel" }) });
    try {
      const res = await apiFetch(`${cancelApi.url}/api/export/choose-file`, cancelApi.token, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: file, defaultName: "a.png" }),
      });
      expect(await res.json()).toEqual({ status: "cancel" });
      const exported = await apiFetch(`${cancelApi.url}/api/export/png`, cancelApi.token, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: file, handle: "nope", size: "1x" }),
      });
      expect(exported.status).toBe(400);
      await expect(exported.json()).resolves.toMatchObject({ error: expect.stringMatching(/Unknown or expired/) });
    } finally {
      await cancelApi.close();
    }

    const unsupportedApi = await listenApi(dir, {
      dialogRunner: stubDialog({ status: "unsupported" }),
      dialogSupport: { saveFile: false, openFile: false, folder: false },
    });
    try {
      const info = await apiFetch(`${unsupportedApi.url}/api/export/dialog`, unsupportedApi.token);
      expect(await info.json()).toEqual({ saveFile: false, openFile: false, folder: false });
      const res = await apiFetch(`${unsupportedApi.url}/api/export/choose-folder`, unsupportedApi.token, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: file }),
      });
      expect(await res.json()).toEqual({ status: "unsupported" });
    } finally {
      await unsupportedApi.close();
    }
  });

  it("asks before replacing an existing file unless the save dialog already confirmed", async () => {
    const dir = await tempDir("ld-dialog-exists-");
    const file = path.join(dir, "icon.design.json");
    await saveDocumentFile(file, iconDoc());
    const dest = path.join(dir, "exists.png");
    await writeFile(dest, "old");

    const confirmApi = await listenApi(dir, {
      dialogRunner: stubDialog({ status: "ok", path: dest, existed: false }),
    });
    try {
      const chosen = await apiFetch(`${confirmApi.url}/api/export/choose-file`, confirmApi.token, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: file, defaultName: "exists.png" }),
      });
      const { handle } = (await chosen.json()) as { handle: string };
      const blocked = await apiFetch(`${confirmApi.url}/api/export/png`, confirmApi.token, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: file, handle }),
      });
      expect(blocked.status).toBe(409);
      expect(await blocked.json()).toMatchObject({ code: "exists", files: ["exists.png"] });
      expect(await readFile(dest, "utf8")).toBe("old");

      const replaced = await apiFetch(`${confirmApi.url}/api/export/png`, confirmApi.token, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: file, handle, overwrite: true }),
      });
      expect(replaced.status).toBe(200);
      expect(readPngSize(await readFile(dest)).width).toBeGreaterThan(0);
    } finally {
      await confirmApi.close();
    }

    await writeFile(dest, "old");
    const nativeConfirm = await listenApi(dir, {
      dialogRunner: stubDialog({ status: "ok", path: dest, existed: true }),
    });
    try {
      const chosen = await apiFetch(`${nativeConfirm.url}/api/export/choose-file`, nativeConfirm.token, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: file, defaultName: "exists.png" }),
      });
      const { handle } = (await chosen.json()) as { handle: string };
      const exported = await apiFetch(`${nativeConfirm.url}/api/export/png`, nativeConfirm.token, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: file, handle }),
      });
      expect(exported.status).toBe(200);
    } finally {
      await nativeConfirm.close();
    }
  });
});

describe("ops size export", () => {
  it("returns width height scale from exportPngOp", async () => {
    const dir = await tempDir("ld-ops-size-");
    const file = path.join(dir, "icon.design.json");
    await saveDocumentFile(file, iconDoc());
    const result = await exportPngOp(file, path.join(dir, "a.png"), { size: "64w" });
    expect(result).toMatchObject({ width: 64, height: 48, scale: 0.5, size: "64w" });
  });

  it("refuses to overwrite a directory", async () => {
    const dir = await tempDir("ld-ops-dir-");
    const file = path.join(dir, "icon.design.json");
    await saveDocumentFile(file, iconDoc());
    const target = path.join(dir, "as-dir");
    await mkdir(target);
    await expect(exportPngOp(file, target, { size: "1x", overwrite: true })).rejects.toThrow(/directory/);
  });
});
