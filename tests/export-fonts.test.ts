import { readFile } from "node:fs/promises";
import path from "node:path";
import { Resvg } from "@resvg/resvg-js";
import { describe, expect, it } from "vitest";
import { addNodes, createEmptyDocument, firstFrame } from "../src/core/document.js";
import { prepareFrameForExport } from "../src/core/export-prepare.js";
import { BUNDLED_FONT_FILES, bundledFontsSuffice, resvgFontOptions } from "../src/core/fonts.js";
import { loadDocumentFile } from "../src/core/io.js";
import { exportFramePngResult, framePngSource } from "../src/core/png.js";
import type { Frame } from "../src/core/types.js";
import { diffPng, ROOT } from "./helpers.js";

const MIXED = ["日本語のテキスト", "Symbols → ★ ♥ © ™ € ±", "Emoji 🎮🔥✨", "Plain GO!", "混在 Mixed 123", "Ⅻ ① ※ 〒"];

async function textFrame(contents: string[]): Promise<Frame> {
  const doc = addNodes(createEmptyDocument({ frame: { width: 512, height: 360, fill: "#20242c" } }), [
    { type: "rect", x: 16, y: 16, width: 480, height: 328, cornerRadius: 48, fill: "#6c5ce7" },
    ...contents.map((content, i) => ({ type: "text" as const, content, fontSize: 28, fontWeight: i % 2 ? 800 : 400, fill: "#ffffff", x: 32, y: 24 + i * 52 })),
  ]).document;
  return (await prepareFrameForExport(firstFrame(doc))).frame;
}

/** The PNG as it was drawn before this change: system fonts always loaded for text. */
function withSystemFonts(frame: Frame): Buffer {
  const { svg, background } = framePngSource(frame);
  const options = { ...resvgFontOptions(svg), loadSystemFonts: true };
  return Buffer.from(new Resvg(svg, { fitTo: { mode: "zoom", value: 1 }, background, font: options }).render().asPng());
}

describe("system fonts load only when text needs them", () => {
  it("draws Inter-only text the same as the golden made before the change", async () => {
    const doc = await loadDocumentFile(path.join(ROOT, "fixtures/inter-text.design.json"));
    const { frame } = await prepareFrameForExport(firstFrame(doc));
    expect(resvgFontOptions(framePngSource(frame).svg).loadSystemFonts).toBe(false);
    const golden = await readFile(path.join(ROOT, "fixtures/inter-text.golden.png"));
    expect(diffPng(exportFramePngResult(frame).png, golden).mismatch).toBe(0);
  });

  it("keeps system fonts for Japanese, symbols, and emoji, and draws the same PNG as with them", async () => {
    const frame = await textFrame(MIXED);
    expect(resvgFontOptions(framePngSource(frame).svg).loadSystemFonts).toBe(true);
    expect(exportFramePngResult(frame).png.equals(withSystemFonts(frame))).toBe(true);
  });

  it("draws the same PNG without system fonts for Latin text and symbols Inter has", async () => {
    const frame = await textFrame(["GO! Level 12", "Inter → arrows ★?", "“Quotes” — dash …", "Ünïcödé àéîõü ß"]);
    expect(resvgFontOptions(framePngSource(frame).svg).loadSystemFonts).toBe(false);
    expect(exportFramePngResult(frame).png.equals(withSystemFonts(frame))).toBe(true);
  });

  it.each([
    ['<text font-family="Inter, sans-serif"><tspan>GO &amp; &#x2192; &#65;</tspan></text>', true],
    ['<text font-family="sans-serif">Hi</text><text font-family="&apos;Inter&apos;">A</text>', true],
    ['<text font-family="Inter, sans-serif">あ</text>', false],
    ['<text font-family="Inter">&#x3042;</text>', false],
    ['<text font-family="Arial, Inter">GO</text>', false],
    ['<text font-family="Inter"><tspan font-family="Noto Sans">GO</tspan></text>', false],
    ["<text>GO</text>", false],
    ['<style>text { font-family: Arial }</style><text font-family="Inter">GO</text>', false],
    ['<text font-family="Inter">&nbsp;</text>', false],
  ])("decides from family, characters, and CSS: %s", (body, expected) => {
    expect(bundledFontsSuffice(`<svg xmlns="http://www.w3.org/2000/svg">${body}</svg>`)).toBe(expected);
  });

  it("reads the bundled faces' character map", () => {
    expect(BUNDLED_FONT_FILES).toHaveLength(3);
    expect(bundledFontsSuffice('<text font-family="Inter">AZaz09ß€→★</text>')).toBe(true);
    expect(bundledFontsSuffice('<text font-family="Inter">🎮</text>')).toBe(false);
  });
});
