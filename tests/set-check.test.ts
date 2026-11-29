import { writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { addFrame, addNodes, createEmptyDocument, setStyle } from "../src/core/document.js";
import { saveDocumentFile } from "../src/core/io.js";
import { resolveRealPath } from "../src/core/paths.js";
import { checkSet, SET_CHECK_MAX_FILES } from "../src/core/set-check.js";
import type { AddNodeInput, DesignDocument } from "../src/core/types.js";
import { tempDir } from "./helpers.js";

const TOKENS = { colors: { brand: "#ff3366", ink: "#1b1b2f" }, outlines: { line: { width: 8, color: "ink" } } };

/** A 256 icon: outlined group with a 180 px body. */
function icon(extra: AddNodeInput[] = [], options: { outline?: number; body?: number; side?: number } = {}): AddNodeInput {
  const side = options.side ?? 256;
  const body = options.body ?? (180 * side) / 256;
  const offset = (side - body) / 2;
  return {
    type: "group",
    name: "Icon",
    ...(options.outline ? { outline: { stroke: "#1b1b2f", strokeWidth: options.outline } } : { use: { outline: "line" } }),
    children: [{ type: "ellipse", name: "Body", x: offset, y: offset, width: body, height: body, use: { fill: "brand" } }, ...extra],
  };
}

async function writeSet(dir: string, name: string, frames: Array<{ node: AddNodeInput; side?: number }>, tokens = true) {
  let doc: DesignDocument = createEmptyDocument({ name, frame: false });
  if (tokens) doc = setStyle(doc, TOKENS).document;
  const ids: Array<{ frameId: string; nodeIds: string[] }> = [];
  frames.forEach(({ node, side = 256 }, index) => {
    const added = addFrame(doc, { name: `${name} ${index + 1}`, width: side, height: side, x: index * 300 });
    doc = added.document;
    const result = addNodes(doc, [node], added.frame.id);
    doc = result.document;
    ids.push({ frameId: added.frame.id, nodeIds: [result.nodes[0].id, ...(result.nodes[0].type === "group" ? result.nodes[0].children.map((c) => c.id) : [])] });
  });
  const file = path.join(dir, `${name}.design.json`);
  await saveDocumentFile(file, doc);
  return { file: resolveRealPath(file), ids, doc };
}

describe("checkSet", () => {
  it("returns no outliers for a consistent set across files and frame sizes", async () => {
    const dir = await tempDir("ld-set-clean-");
    const a = await writeSet(dir, "a", [{ node: icon() }, { node: icon() }]);
    // A 512 frame with a 16 px outline matches 8 px at 256 once normalized.
    const b = await writeSet(dir, "b", [{ node: icon([], { outline: 16, side: 512 }), side: 512 }]);
    const result = await checkSet({ files: [a.file, b.file] });
    expect(result.outliers).toEqual([]);
    expect(result.summary).toMatchObject({ files: 2, frames: 3, outliers: 0, paletteSize: 2 });
    expect(result.stats.outlineMedian).toBeCloseTo(16);
    expect(result.stats.silhouetteMedian).toBeCloseTo(180 / 256);
  });

  it("flags an off-palette color, a thick outline, and an oversized silhouette with exact ids", async () => {
    const dir = await tempDir("ld-set-outliers-");
    const set = await writeSet(dir, "set", [
      { node: icon() },
      { node: icon([{ type: "rect", name: "Spot", x: 100, y: 100, width: 20, height: 20, fill: "#00ff00" }]) },
      { node: icon([], { outline: 24 }) },
      { node: icon([], { body: 250 }) },
      { node: icon([{ type: "rect", name: "Near", x: 100, y: 100, width: 20, height: 20, fill: "#ff3a6a" }]) },
    ]);
    const result = await checkSet({ files: [set.file] });
    const [, spot, thick, big] = set.ids;
    expect(result.outliers).toEqual([
      {
        kind: "off_palette",
        path: set.file,
        frameId: spot.frameId,
        frameName: "set 2",
        nodeId: spot.nodeIds[2],
        property: "fill",
        color: "#00ff00",
        nearest: expect.any(String),
        distance: expect.any(Number),
      },
      {
        kind: "outline_width",
        path: set.file,
        frameId: thick.frameId,
        frameName: "set 3",
        nodeId: thick.nodeIds[0],
        source: "outline",
        width: 24,
        normalized: 48,
        median: 16,
      },
      {
        kind: "silhouette_size",
        path: set.file,
        frameId: big.frameId,
        frameName: "set 4",
        fraction: 250 / 256,
        median: 180 / 256,
      },
    ]);
    expect(result.summary.outliers).toBe(3);
  });

  it("uses the palette option and the color tolerance", async () => {
    const dir = await tempDir("ld-set-palette-");
    const set = await writeSet(dir, "p", [
      { node: icon() },
      { node: icon([{ type: "rect", x: 100, y: 100, width: 20, height: 20, fill: "#00ff00" }]) },
    ]);
    expect((await checkSet({ files: [set.file], palette: ["#00ff00"] })).outliers).toEqual([]);
    const strict = await checkSet({ files: [set.file], palette: ["#00f000"], colorTolerance: 5 });
    expect(strict.outliers).toHaveLength(1);
    expect(strict.outliers[0]).toMatchObject({ kind: "off_palette", nearest: "#00f000", distance: 15 });
    await expect(checkSet({ files: [set.file], palette: ['#fff"/>'] })).rejects.toThrow(/palette\.0.*not a hex color/);
  });

  it("checks gradient stops, effect colors, and outline colors; ignores transparent and hidden", async () => {
    const dir = await tempDir("ld-set-paints-");
    const set = await writeSet(
      dir,
      "g",
      [
        {
          node: {
            type: "group",
            outline: { stroke: "#123456", strokeWidth: 8 },
            effects: [{ type: "outerGlow", blur: 4, color: "#abcdef" }],
            children: [
              {
                type: "rect",
                width: 180,
                height: 180,
                x: 38,
                y: 38,
                fill: { type: "linear", stops: [{ offset: 0, color: "#000000" }, { offset: 1, color: "#fedcba" }] },
              },
              { type: "rect", width: 10, height: 10, x: 100, y: 100, fill: "#ffffff00" },
              { type: "rect", width: 10, height: 10, x: 100, y: 100, fill: "#777777", visible: false },
            ],
          },
        },
        { node: icon() },
      ],
      true,
    );
    const result = await checkSet({ files: [set.file], palette: ["#000000"] });
    const offs = result.outliers.filter((item) => item.kind === "off_palette").map((item) => [item.property, item.color]);
    expect(offs).toEqual([
      ["outline.stroke", "#123456"],
      ["effects.0.color", "#abcdef"],
      ["fill.stops.1", "#fedcba"],
    ]);
  });

  it("skips off_palette without a palette and lists the most used colors", async () => {
    const dir = await tempDir("ld-set-nopalette-");
    const plain: AddNodeInput = {
      type: "group",
      outline: { stroke: "#1b1b2f", strokeWidth: 8 },
      children: [{ type: "ellipse", x: 38, y: 38, width: 180, height: 180, fill: "#ff3366" }],
    };
    const set = await writeSet(dir, "n", [{ node: plain }, { node: plain }], false);
    const result = await checkSet({ files: [set.file] });
    expect(result.summary.paletteSize).toBe(0);
    expect(result.summary.notes.join(" ")).toMatch(/Palette is empty.*off_palette skipped/);
    expect(result.outliers).toEqual([]);
    expect(result.stats.colors).toEqual([
      { color: "#1b1b2f", count: 2, frames: 2 },
      { color: "#ff3366", count: 2, frames: 2 },
    ]);
  });

  it("returns no outliers for zero or one item, with a note", async () => {
    const dir = await tempDir("ld-set-one-");
    const one = await writeSet(dir, "one", [{ node: icon([], { outline: 40 }) }]);
    const result = await checkSet({ files: [one.file] });
    expect(result.outliers).toEqual([]);
    expect(result.summary.notes.join(" ")).toMatch(/Need at least 2 frames to compare; found 1/);
    const empty = await writeSet(dir, "empty", []);
    expect((await checkSet({ files: [empty.file] })).summary.frames).toBe(0);
  });

  it("falls back to stroke widths in frames without group outlines", async () => {
    const dir = await tempDir("ld-set-stroke-");
    const stroked = (width: number): AddNodeInput => ({
      type: "ellipse",
      x: 38,
      y: 38,
      width: 180,
      height: 180,
      fill: "#ff3366",
      stroke: "#1b1b2f",
      strokeWidth: width,
    });
    const set = await writeSet(dir, "s", [{ node: stroked(6) }, { node: stroked(6) }, { node: stroked(20) }]);
    const result = await checkSet({ files: [set.file] });
    expect(result.outliers).toEqual([
      expect.objectContaining({ kind: "outline_width", nodeId: set.ids[2].nodeIds[0], source: "stroke", width: 20, normalized: 40, median: 12 }),
    ]);
  });

  it("reads .design.json documents only and caps the file count", async () => {
    const dir = await tempDir("ld-set-paths-");
    const notes = path.join(dir, "notes.json");
    await writeFile(notes, JSON.stringify({ secret: "do-not-leak" }));
    await expect(checkSet({ files: [notes] })).rejects.toThrow(/\.design\.json documents only/);
    await expect(checkSet({ files: [notes] })).rejects.not.toThrow(/do-not-leak/);
    await expect(checkSet({ files: ["/etc/passwd"] })).rejects.toThrow(/\.design\.json documents only/);
    await expect(checkSet({ files: [path.join(dir, "missing.design.json")] })).rejects.toThrow(/File not found/);
    const many = Array.from({ length: SET_CHECK_MAX_FILES + 1 }, (_, i) => path.join(dir, `${i}.design.json`));
    await expect(checkSet({ files: many })).rejects.toThrow(/at most 200 files/);
    await expect(checkSet({ files: [] })).rejects.toThrow(/at least one/);
  });
});
