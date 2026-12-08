import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Resvg } from "@resvg/resvg-js";
import { PNG } from "pngjs";
import { describe, expect, it } from "vitest";
import { addNodes, createEmptyDocument, firstFrame } from "../src/core/document.js";
import { prepareFrameForExport } from "../src/core/export-prepare.js";
import { faceCodePoints, facesInFiles, fontCatalog, matchFace } from "../src/core/font-catalog.js";
import { BUNDLED_FONT_FILES } from "../src/core/fonts.js";
import { saveDocumentFile } from "../src/core/io.js";
import { exportFramePngResult, framePngSource, rasterizeSvg } from "../src/core/png.js";
import { fontFamilyList } from "../src/core/text-fonts.js";
import type { Frame, TextNode } from "../src/core/types.js";
import { diffPng, ROOT, runCli, tempDir } from "./helpers.js";

const BANGERS = path.join(ROOT, "tests/fixtures/fonts/bangers/Bangers-Regular.ttf");
const MAC = process.platform === "darwin";
const MENLO = "/System/Library/Fonts/Menlo.ttc";
const MARU = "/System/Library/Fonts/ヒラギノ丸ゴ ProN W4.ttc";
const LATIN = "Mag 0{}";

/** A document folder with one text node; `fonts` are copied into its fonts/ folder. */
async function textDocument(fontFamily: string, content: string, fonts: string[] = []) {
  const dir = await tempDir("local-design-font-");
  await mkdir(path.join(dir, "fonts"));
  for (const font of fonts) await copyFile(font, path.join(dir, "fonts", path.basename(font)));
  const { document } = addNodes(createEmptyDocument({ frame: { width: 640, height: 120, fill: "#ffffff" } }), [
    { type: "text", content, fontFamily, fontSize: 56, fill: "#000000", x: 16, y: 16 },
  ]);
  const file = path.join(dir, "font.design.json");
  await saveDocumentFile(file, document);
  return { file, frame: firstFrame(document) };
}

async function exportText(fontFamily: string, content: string, fonts: string[] = []) {
  const doc = await textDocument(fontFamily, content, fonts);
  const prepared = await prepareFrameForExport(doc.frame, doc.file);
  return { ...doc, ...prepared, png: exportFramePngResult(prepared.frame, { fontFiles: prepared.fontFiles }).png };
}

function textOf(frame: Frame): TextNode {
  const node = frame.children[0];
  if (node.type !== "text") throw new Error("not text");
  return node;
}

/** Pixels that differ in the columns left of `maxX` (all rows). */
function diffLeftOf(a: Buffer, b: Buffer, maxX: number): number {
  const crop = (buffer: Buffer) => {
    const png = PNG.sync.read(buffer);
    const out = new PNG({ width: Math.floor(maxX), height: png.height });
    PNG.bitblt(png, out, 0, 0, out.width, png.height, 0, 0);
    return PNG.sync.write(out);
  };
  return diff(crop(a), crop(b));
}

function diff(a: Buffer, b: Buffer): number {
  return diffPng(a, b, 0).mismatch;
}

/** The frame drawn by resvg with only `file` loaded: whatever it draws must come from that font. */
function drawnWithOnly(frame: Frame, file: string): Buffer {
  const { svg, background } = framePngSource(frame);
  return Buffer.from(new Resvg(svg, { background, font: { loadSystemFonts: false, fontFiles: [file] } }).render().asPng());
}

/** A character the face lacks, so the text needs a second font. */
function missingChar(file: string, family: string): string {
  const face = matchFace(facesInFiles([file]), family, 400)!;
  return ["忘", "✔", "🎉"].find((char) => !faceCodePoints(face).has(char.codePointAt(0)!)) ?? "";
}

function userFont(): { family: string; file: string } | null {
  if (!MAC) return null;
  const userDir = path.join(os.homedir(), "Library/Fonts");
  const faces = fontCatalog(BUNDLED_FONT_FILES);
  for (const face of faces) {
    if (!face.file.startsWith(userDir) || face.variable || !face.outlines || face.weight !== 400 || face.italic) continue;
    const family = face.families[0];
    // Only families resvg would take from this very file (not one also installed elsewhere).
    if (matchFace(faces, family, 400)?.file === face.file) return { family, file: face.file };
  }
  return null;
}

const USER_FONT = userFont();

/**
 * Text in `family` followed by a character it lacks: the part it has must look exactly like the
 * same text alone, and that text alone must look like it does with only the font's file loaded.
 * (resvg 2.6 used to redraw the whole node in the fallback font.)
 */
async function expectDrawnIn(family: string, file: string, fonts: string[] = []) {
  const alone = await exportText(family, LATIN, fonts);
  expect(diff(alone.png, drawnWithOnly(alone.frame, file))).toBe(0);
  const extra = missingChar(file, family);
  expect(extra).not.toBe("");
  const mixed = await exportText(family, `${LATIN} ${extra}`, fonts);
  const runs = textOf(mixed.frame).metrics?.runs?.[0];
  expect(runs?.[0]).toMatchObject({ text: `${LATIN} `, fontFamily: family });
  expect(runs?.[1].text).toBe(extra);
  expect(diffLeftOf(mixed.png, alone.png, 16 + runs![1].x)).toBe(0);
  // Not just any font: the fallback draws the same letters differently.
  const fallback = await exportText("Inter", LATIN);
  expect(diff(alone.png, fallback.png)).toBeGreaterThan(100);
}

describe("fontFamily is drawn as written in PNG export", () => {
  it.skipIf(!MAC || !existsSync(MENLO))("Menlo, with Japanese after it (macOS only)", async () => {
    await expectDrawnIn("Menlo", MENLO);
  });

  it.skipIf(!MAC || !existsSync(MARU))("Hiragino Maru Gothic ProN, with a symbol it lacks (macOS only)", async () => {
    await expectDrawnIn("Hiragino Maru Gothic ProN", MARU);
  });

  it.skipIf(!USER_FONT)(`a font the user installed in ~/Library/Fonts${USER_FONT ? ` (${USER_FONT.family})` : " (skipped: none found)"}`, async () => {
    await expectDrawnIn(USER_FONT!.family, USER_FONT!.file);
  });

  it("Bangers from the document's fonts/ folder", async () => {
    await expectDrawnIn("Bangers", BANGERS, [BANGERS]);
  });

  it("draws the same in SVG export as in PNG export", async () => {
    const doc = await textDocument("Bangers", `${LATIN} 忘年会`, [BANGERS]);
    const out = path.join(path.dirname(doc.file), "out.svg");
    const png = path.join(path.dirname(doc.file), "out.png");
    await runCli(["export-svg", doc.file, "--out", out]);
    await runCli(["export-png", doc.file, "--out", png]);
    const svg = await readFile(out, "utf8");
    expect(svg).toMatch(/<tspan x="[\d.]+" y="56">Mag 0\{\} <\/tspan><tspan x="[\d.]+" y="56"( font-family="[^"]+")?>忘年会<\/tspan>/);
    const fontFiles = [path.join(path.dirname(doc.file), "fonts/Bangers-Regular.ttf")];
    expect(diff(rasterizeSvg(svg, 1, undefined, fontFiles), await readFile(png))).toBe(0);
  });
});

describe("font warnings", () => {
  it("warns in CLI export when the family is not found, and draws Inter", async () => {
    const doc = await textDocument("Bangers", LATIN);
    const out = path.join(path.dirname(doc.file), "out.png");
    const result = JSON.parse((await runCli(["export-png", doc.file, "--out", out])).stdout);
    const id = textOf(doc.frame).id;
    expect(result.warnings).toContainEqual({
      code: "font_missing",
      id,
      fontFamily: "Bangers",
      message: expect.stringContaining("fonts/ folder"),
    });
    const inter = await exportText("Inter", LATIN);
    expect(diff(await readFile(out), inter.png)).toBe(0);
  });

  it("does not warn once the font file is in the document folder", async () => {
    const doc = await textDocument("Bangers", LATIN, [BANGERS]);
    const out = path.join(path.dirname(doc.file), "out.png");
    const result = JSON.parse((await runCli(["export-png", doc.file, "--out", out])).stdout);
    expect(result.warnings.map((warning: { code: string }) => warning.code)).not.toContain("font_missing");
  });

  const faces = MAC ? fontCatalog(BUNDLED_FONT_FILES) : [];
  const userFirst = [...faces].sort((a, b) => Number(b.file.startsWith(os.homedir())) - Number(a.file.startsWith(os.homedir())));
  const variable = userFirst.find(
    (face) => face.variable && !face.families[0].startsWith(".") && matchFace(faces, face.families[0], 900)?.variable,
  );
  it.skipIf(!variable)(`warns that a variable font draws one weight${variable ? ` (${variable.families[0]})` : " (skipped: no variable font installed)"}`, async () => {
    const family = variable!.families[0];
    const doc = await textDocument(family, LATIN);
    const out = path.join(path.dirname(doc.file), "out.png");
    const result = JSON.parse((await runCli(["export-png", doc.file, "--out", out, "--size", "1x"])).stdout);
    expect(result.warnings.map((warning: { code: string }) => warning.code)).not.toContain("font_variable");
    const node = textOf(doc.frame);
    await runCli(["update-node", doc.file, node.id, "--json", JSON.stringify({ fontWeight: 900 })]);
    const heavy = JSON.parse((await runCli(["export-png", doc.file, "--out", out])).stdout);
    expect(heavy.warnings).toContainEqual(
      expect.objectContaining({ code: "font_variable", id: node.id, fontFamily: family, weight: variable!.weight }),
    );
  });
});

describe("font catalog", () => {
  it("reads family, weight, and outlines the way resvg does", () => {
    expect(facesInFiles([BANGERS])).toEqual([
      expect.objectContaining({ families: ["Bangers"], weight: 400, italic: false, variable: false, outlines: true }),
    ]);
    const inter = facesInFiles(BUNDLED_FONT_FILES);
    expect(inter.map((face) => [face.families[0], face.weight])).toEqual([
      ["Inter", 400],
      ["Inter", 700],
      ["Inter", 800],
    ]);
    // CSS weight matching, as in fontdb: 500 → 400, 600 → 700, 300 → 400, 900 → 800.
    expect([500, 600, 300, 900].map((weight) => matchFace(inter, "Inter", weight)?.weight)).toEqual([400, 700, 400, 800]);
    expect(matchFace(inter, "inter", 400)).toBeNull();
  });

  it.skipIf(!MAC || !existsSync(MENLO))("reads every face of a .ttc collection (macOS only)", () => {
    expect(facesInFiles([MENLO]).map((face) => [face.index, face.weight, face.italic])).toEqual([
      [0, 400, false],
      [1, 700, false],
      [2, 400, true],
      [3, 700, true],
    ]);
  });

  it("skips a broken font whose tables claim more bytes than the file has", async () => {
    const font = Buffer.alloc(44);
    font.writeUInt32BE(0x00010000, 0);
    font.writeUInt16BE(2, 4);
    for (const [index, tag] of ["name", "cmap"].entries()) {
      font.write(tag, 12 + index * 16, "latin1");
      font.writeUInt32BE(44, 20 + index * 16);
      font.writeUInt32BE(0xfffffff0, 24 + index * 16);
    }
    const file = path.join(await tempDir(), "broken.ttf");
    await writeFile(file, font);
    expect(facesInFiles([file])).toEqual([]);
  });

  it("splits a CSS family list and maps generic names to resvg's", () => {
    expect(fontFamilyList(`"Menlo", 'Hiragino Sans', monospace, sans-serif`)).toEqual([
      "Menlo",
      "Hiragino Sans",
      "Courier New",
      "Inter",
    ]);
  });
});
