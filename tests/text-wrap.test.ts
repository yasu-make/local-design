import { describe, expect, it } from "vitest";
import {
  addNodes,
  applyMeasuredText,
  createEmptyDocument,
  findNode,
  firstFrame,
  resizeTextWidth,
  scaleTextFromCorner,
  updateNodes,
} from "../src/core/document.js";
import { faceCodePoints } from "../src/core/font-catalog.js";
import { loadDocumentFile, saveDocumentFile } from "../src/core/io.js";
import { exportFaces } from "../src/core/text-fonts.js";
import { exportFramePngResult } from "../src/core/png.js";
import { frameToSvg } from "../src/core/svg.js";
import { apply, nodeLocalMatrix } from "../src/core/transform.js";
import { lineBaseline, textLayoutLines, textMetricsKey, wrapText } from "../src/core/text-layout.js";
import { measureFrameTexts, refreshDocumentTextMetrics } from "../src/core/text-measure.js";
import type { AddNodeInput, DesignDocument, TextNode } from "../src/core/types.js";
import { pngDarkBands as darkBands, ROOT, tempFile } from "./helpers.js";

/** Every character 10 wide, plus letter spacing (not drawn after the last one). */
const mono = (spacing = 0) => (text: string) => {
  const advance = [...text].length * (10 + spacing);
  return { advance, right: advance - spacing };
};

// No i or j: their dots would read as lines of their own in the PNG bands.
const SENTENCE = "Two brown foxes run over a lazy cat and a dog";

function textDoc(input: Partial<AddNodeInput>): { doc: DesignDocument; id: string } {
  const base = createEmptyDocument({ frame: { width: 600, height: 400, fill: "#ffffff" } });
  const { document, nodes } = addNodes(base, [
    { type: "text", content: SENTENCE, fontFamily: "Inter", fontSize: 32, fill: "#000000", x: 20, y: 20, ...input } as AddNodeInput,
  ]);
  return { doc: document, id: nodes[0].id };
}

function measured(doc: DesignDocument): DesignDocument {
  const copy = structuredClone(doc);
  refreshDocumentTextMetrics(copy);
  return copy;
}

function textOf(doc: DesignDocument, id: string): TextNode {
  return findNode(doc, id) as TextNode;
}

describe("wrapText", () => {
  it("wraps English at spaces and leaves the spaces at wrap points out", () => {
    expect(wrapText("aa bb cc dd", 50, mono())).toEqual(["aa bb", "cc dd"]);
    expect(wrapText("aa bb cc dd", 49, mono())).toEqual(["aa", "bb", "cc", "dd"]);
  });

  it("breaks a word between letters only when the word alone is wider than the line", () => {
    expect(wrapText("hi abcdefghij ok", 40, mono())).toEqual(["hi", "abcd", "efgh", "ij", "ok"]);
    expect(wrapText("hi abcd", 40, mono())).toEqual(["hi", "abcd"]);
  });

  it("wraps Japanese between characters, keeping closing marks off the start of a line", () => {
    expect(wrapText("あいうえおかきくけこ", 40, mono())).toEqual(["あいうえ", "おかきく", "けこ"]);
    expect(wrapText("あいう。えお", 30, mono())).toEqual(["あい", "う。え", "お"]);
  });

  it("keeps written line breaks and wraps each line", () => {
    expect(wrapText("aa bb\ncc dd ee\n\nff", 50, mono())).toEqual(["aa bb", "cc dd", "ee", "", "ff"]);
  });

  it("fits lines by the ink's right edge, so letter spacing after the last character does not count", () => {
    // "aa bb" = 5 × 12 = 60, minus the spacing after the last b = 58.
    expect(wrapText("aa bb cc", 58, mono(2))).toEqual(["aa bb", "cc"]);
    expect(wrapText("aa bb cc", 57, mono(2))).toEqual(["aa", "bb", "cc"]);
  });
});

describe("fixed-width text layout (resvg)", () => {
  it("measures lines from resvg advances, height = lines × lineHeight, baselines one line height apart", () => {
    const { doc, id } = textDoc({ textAutoResize: "fixed-width", width: 260, lineHeight: 1.5 });
    const node = textOf(measured(doc), id);
    const lines = node.metrics!.lines!;
    expect(lines.length).toBeGreaterThanOrEqual(3);
    expect(lines.join(" ")).toBe(SENTENCE);
    expect(node.width).toBe(260);
    expect(node.height).toBe(lines.length * 32 * 1.5);
    expect(node.metrics!.box[2]).toBeLessThanOrEqual(262);
  });

  it("aligns each wrapped line within the width for center and right", () => {
    for (const textAlign of ["center", "right"] as const) {
      const { doc } = textDoc({ textAutoResize: "fixed-width", width: 300, textAlign });
      const frame = structuredClone(firstFrame(doc));
      measureFrameTexts(frame);
      const bands = darkBands(exportFramePngResult(frame, {}).png);
      expect(bands.length).toBeGreaterThanOrEqual(2);
      for (const band of bands) {
        if (textAlign === "right") expect(Math.abs(band.right - 320)).toBeLessThanOrEqual(2);
        else expect(Math.abs((band.left + band.right) / 2 - 170)).toBeLessThanOrEqual(2);
      }
    }
  });

  it("SVG, PNG, metrics and the editor height agree on the lines (bundled Inter)", () => {
    const { doc, id } = textDoc({ textAutoResize: "fixed-width", width: 240, lineHeight: 1.5 });
    const frame = structuredClone(firstFrame(doc));
    measureFrameTexts(frame);
    const node = frame.children[0] as TextNode;
    const count = node.metrics!.lines!.length;
    expect(count).toBeGreaterThanOrEqual(3);

    const ys = [...new Set([...frameToSvg(frame).matchAll(/<tspan x="[^"]*" y="([^"]+)"/g)].map((match) => Number(match[1])))];
    expect(ys).toEqual(node.metrics!.lines!.map((_, index) => lineBaseline(node, index)));

    expect(darkBands(exportFramePngResult(frame, {}).png)).toHaveLength(count);

    // The editor takes the server's measurement after saving.
    const edited = applyMeasuredText(doc, { [id]: { metrics: node.metrics, width: node.width, height: node.height } });
    const shown = textOf(edited, id);
    expect(textLayoutLines(shown)).toEqual(node.metrics!.lines);
    expect(shown.height).toBe(count * 32 * 1.5);
  });

  // CI runners may have no Japanese font; resvg then draws nothing for these characters.
  const hasJapaneseFont = exportFaces([]).some((face) => face.outlines && faceCodePoints(face).has("吾".codePointAt(0)!));
  it.skipIf(!hasJapaneseFont)("wraps Japanese text in a system font by characters", () => {
    const { doc, id } = textDoc({
      content: "吾輩は猫である。名前はまだ無い。",
      fontFamily: "Inter, Hiragino Sans, Yu Gothic, Noto Sans CJK JP, sans-serif",
      textAutoResize: "fixed-width",
      width: 140,
    });
    const lines = textOf(measured(doc), id).metrics!.lines!;
    expect(lines.length).toBeGreaterThanOrEqual(3);
    expect(lines.join("")).toBe("吾輩は猫である。名前はまだ無い。");
    expect(lines.some((line) => line.startsWith("。"))).toBe(false);
  });
});

describe("fixed-width text in files", () => {
  it("round-trips through save and load without measuring again", async () => {
    const { doc, id } = textDoc({ textAutoResize: "fixed-width", width: 240 });
    const before = measured(doc);
    const file = await tempFile("wrap.design.json");
    await saveDocumentFile(file, before);
    const loaded = await loadDocumentFile(file);
    const node = textOf(loaded, id);
    expect(node.textAutoResize).toBe("fixed-width");
    expect(node.width).toBe(240);
    expect(node.metrics!.lines).toEqual(textOf(before, id).metrics!.lines);
    expect(refreshDocumentTextMetrics(loaded)).toEqual([]);
    expect(frameToSvg(firstFrame(loaded))).toBe(frameToSvg(firstFrame(before)));
  });

  it("draws files without the field as before: auto-width keys and SVG do not change", async () => {
    const doc = await loadDocumentFile(`${ROOT}/fixtures/render.design.json`);
    const texts = firstFrame(doc).children.filter((node): node is TextNode => node.type === "text");
    expect(texts.length).toBeGreaterThan(0);
    const explicit = structuredClone(doc);
    for (const node of firstFrame(explicit).children) if (node.type === "text") node.textAutoResize = "auto-width";
    expect(frameToSvg(firstFrame(explicit))).toBe(frameToSvg(firstFrame(doc)));
    for (const node of texts) {
      expect(textMetricsKey(node)).toBe(textMetricsKey({ ...node, textAutoResize: "auto-width" }));
      expect(JSON.parse(textMetricsKey(node))).toHaveLength(8);
    }
  });
});

describe("text width handles", () => {
  it("a side drag fixes the width and wraps; the font size and the other side stay", () => {
    const { doc, id } = textDoc({});
    const base = measured(doc);
    const auto = textOf(base, id);
    const right = auto.x + auto.width;
    // Dragging the left side 300 to the right makes it 300 narrower.
    const next = textOf(resizeTextWidth(base, id, "w", 300), id);
    expect(next.textAutoResize).toBe("fixed-width");
    expect(next.fontSize).toBe(32);
    expect(next.width).toBeCloseTo(auto.width - 300, 1);
    expect(next.x + next.width).toBeCloseTo(right, 1);
    expect(textLayoutLines(next).length).toBeGreaterThan(1);
  });

  it("keeps the opposite side in place when the text is rotated", () => {
    const { doc, id } = textDoc({ textAutoResize: "fixed-width", width: 300, rotation: 30 });
    const node = textOf(doc, id);
    const corner = (n: TextNode, fx: number) => apply(nodeLocalMatrix(n), fx * n.width, 0);
    const next = textOf(resizeTextWidth(doc, id, "e", -100), id);
    expect(next.width).toBe(200);
    expect(corner(next, 0).x).toBeCloseTo(corner(node, 0).x, 3);
    expect(corner(next, 0).y).toBeCloseTo(corner(node, 0).y, 3);
  });

  it("a corner drag scales the font size and a fixed width by the same factor", () => {
    const { doc, id } = textDoc({ textAutoResize: "fixed-width", width: 240 });
    const base = measured(doc);
    const node = textOf(base, id);
    const next = textOf(scaleTextFromCorner(base, id, "se", node.width, node.height), id);
    expect(next.fontSize).toBe(64);
    expect(next.width).toBe(480);
    expect(textLayoutLines(next)).toEqual(node.metrics!.lines);
  });

  it("going back to auto width drops the wrap and follows the glyphs", () => {
    const { doc, id } = textDoc({ textAutoResize: "fixed-width", width: 200 });
    const auto = textOf(measured(updateNodes(measured(doc), [{ id, patch: { textAutoResize: "auto-width" } }])), id);
    expect(auto.metrics!.lines).toBeUndefined();
    expect(auto.width).toBeGreaterThan(500);
    expect(auto.width).toBeCloseTo(auto.metrics!.box[2], 1);
  });
});
