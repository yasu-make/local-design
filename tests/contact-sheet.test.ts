import { readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { PNG } from "pngjs";
import { describe, expect, it } from "vitest";
import {
  CONTACT_MAX_CELLS,
  ContactSheetError,
  contactSheetOp,
} from "../src/core/contact-sheet.js";
import { addFrame, addNodes, createEmptyDocument, firstFrame } from "../src/core/document.js";
import { ExportExistsError } from "../src/core/export-write.js";
import { frameWarnings, frameWarningsOp } from "../src/core/frame-warnings.js";
import { saveDocumentFile } from "../src/core/io.js";
import { resolveRealPath } from "../src/core/paths.js";
import { exportReviewOp } from "../src/core/ops.js";
import type { DesignDocument, DesignWarning } from "../src/core/types.js";
import { COPY } from "../src/editor/copy.js";
import { warningTargetId, warningText } from "../src/editor/warning-text.js";
import { tempDir } from "./helpers.js";

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** count frames of 320x180; frame i has a rect, every third one touches the left edge. */
function multiFrameDoc(count: number): DesignDocument {
  let doc = createEmptyDocument({ frame: { name: "F1", width: 320, height: 180, fill: "#204060" } });
  for (let i = 2; i <= count; i += 1) {
    doc = addFrame(doc, { name: `F${i}`, width: 320, height: 180, fill: "#204060" }).document;
  }
  doc.pages[0].frames.forEach((frame, index) => {
    const x = index % 3 === 0 ? 0 : 110;
    doc = addNodes(doc, [{ type: "rect", x, y: 40, width: 100, height: 100, fill: "#ffcc00" }], frame.id).document;
  });
  return doc;
}

async function saved(doc: DesignDocument, name = "sheet.design.json"): Promise<string> {
  const file = path.join(await tempDir(), name);
  await saveDocumentFile(file, doc);
  return file;
}

describe("warningText", () => {
  const suggest = { id: "n1", patch: {} };
  it("says how far and which way to move", () => {
    expect(warningText({ code: "near_edge", contentBounds: [0, 0, 1, 1], dx: 12.4, dy: 0, suggest })).toBe(
      "Too close to edge — move 12px right",
    );
    expect(warningText({ code: "near_edge", contentBounds: [0, 0, 1, 1], dx: 0, dy: -6, suggest })).toBe(
      "Too close to edge — move 6px up",
    );
    expect(warningText({ code: "off_center", contentBounds: [0, 0, 1, 1], dx: 8, dy: -3, suggest })).toBe(
      "Off center — move 8px right, 3px up",
    );
  });

  it("describes text, contrast, and decor warnings", () => {
    expect(
      warningText({ code: "text_overflow", id: "t", box: [0, 0, 1, 1], overflow: { left: 0, top: 0, right: 5.2, bottom: 2 } }),
    ).toBe("Text crosses the frame edge by 5px (right, bottom)");
    const contrast = (background: string): DesignWarning => ({
      code: "low_contrast",
      id: "t",
      ratio: 2.13,
      text: "#333333",
      background,
      box: [0, 0, 1, 1],
    });
    expect(warningText(contrast("#101010"))).toBe("Low contrast (2.1:1) — use a lighter color");
    expect(warningText(contrast("#f0f0f0"))).toBe("Low contrast (2.1:1) — use a darker color");
    expect(warningText({ code: "decor_all", id: "g" })).toBe(COPY.warnings.decorAll);
    expect(warningText({ code: "decor_largest", id: "g", childId: "c" })).toBe(COPY.warnings.decorLargest);
  });

  it("targets the node to fix", () => {
    const cases: Array<[DesignWarning, string]> = [
      [{ code: "off_center", contentBounds: [0, 0, 1, 1], dx: 1, dy: 1, suggest }, "n1"],
      [{ code: "decor_largest", id: "g", childId: "c" }, "c"],
      [{ code: "decor_all", id: "g" }, "g"],
      [{ code: "low_contrast", id: "t", ratio: 1, text: "#000", background: "#000", box: [0, 0, 1, 1] }, "t"],
    ];
    for (const [warning, id] of cases) expect(warningTargetId(warning)).toBe(id);
  });
});

describe("frameWarnings", () => {
  it("combines export warnings with outlined-group decor warnings", async () => {
    const base = createEmptyDocument({ frame: { width: 400, height: 400, fill: "#ffffff" } });
    const { document, nodes } = addNodes(base, [
      { type: "rect", x: 2, y: 150, width: 60, height: 60, fill: "#000000" },
      {
        type: "group",
        x: 150,
        y: 150,
        outline: { stroke: "#000000", strokeWidth: 4 },
        children: [{ type: "rect", x: 0, y: 0, width: 50, height: 50, fill: "#ff0000", role: "decor" }],
      },
    ]);
    const frame = firstFrame(document);
    const codes = frameWarnings(frame).map((warning) => warning.code);
    expect(codes).toContain("near_edge");
    expect(codes).toContain("decor_all");
    const file = await saved(document);
    const fromFile = await frameWarningsOp(file, frame.id);
    expect(fromFile.frameId).toBe(frame.id);
    expect(fromFile.warnings.find((w) => w.code === "decor_all")).toMatchObject({ id: nodes[1].id });
    const review = await exportReviewOp(file, { sizes: ["64w"] });
    expect(review.warnings).toEqual(fromFile.warnings);
  });
});

describe("contactSheetOp", () => {
  it("lays out 12 frames in a 6-column grid with per-frame warnings", async () => {
    const doc = multiFrameDoc(12);
    const file = await saved(doc);
    const result = await contactSheetOp(file);
    expect(result.png.subarray(0, 8)).toEqual(PNG_MAGIC);
    // 6 columns of 160x90 cells (+22px label), 24px pad and gap.
    expect(result.width).toBe(24 * 2 + 6 * 160 + 5 * 24);
    expect(result.height).toBe(24 * 2 + 2 * (90 + 22) + 24);
    const png = PNG.sync.read(result.png);
    expect([png.width, png.height]).toEqual([result.width, result.height]);
    expect(result.items).toHaveLength(12);
    expect(result.items.map((item) => item.name)).toEqual(doc.pages[0].frames.map((frame) => frame.name));
    result.items.forEach((item, index) => {
      expect(item).toMatchObject({ file: resolveRealPath(file), width: 160, height: 90 });
      expect(item.error).toBeUndefined();
      const nearEdge = item.warnings.some((warning) => warning.code === "near_edge");
      expect(nearEdge).toBe(index % 3 === 0);
    });
    // First cell center is the frame fill, not the backdrop.
    const i = ((24 + 45) * png.width + 24 + 150) * 4;
    expect([png.data[i], png.data[i + 1], png.data[i + 2]]).toEqual([0x20, 0x40, 0x60]);
  });

  it("combines files, honors frameIds/columns/grayscale, and marks missing frames", async () => {
    const a = await saved(multiFrameDoc(2), "a.design.json");
    const bDoc = multiFrameDoc(3);
    const b = await saved(bDoc, "b.design.json");
    const all = await contactSheetOp(a, { paths: [b], columns: 2, grayscale: true });
    expect(all.items.map((item) => item.name)).toEqual([
      "a.design.json / F1",
      "a.design.json / F2",
      "b.design.json / F1",
      "b.design.json / F2",
      "b.design.json / F3",
    ]);
    // 3 grid rows, each with a gray copy under it.
    expect(all.width).toBe(24 * 2 + 2 * 160 + 24);
    expect(all.height).toBe(24 * 2 + 6 * (90 + 22) + 5 * 24);

    const wanted = bDoc.pages[0].frames[2].id;
    const picked = await contactSheetOp(b, { frameIds: [wanted, "missing"], cellSize: "64w" });
    expect(picked.items[0]).toMatchObject({ frameId: wanted, width: 64, height: 36 });
    expect(picked.items[1]).toMatchObject({ frameId: "missing", error: "Frame not found: missing", warnings: [] });
  });

  it("rejects too many frames, oversized sheets, and bad options", async () => {
    const big = await saved(multiFrameDoc(CONTACT_MAX_CELLS + 1));
    await expect(contactSheetOp(big)).rejects.toThrow(ContactSheetError);
    const small = await saved(multiFrameDoc(2));
    await expect(contactSheetOp(small, { cellSize: "2048w" })).rejects.toThrow(/exceeds 1024px/);
    await expect(contactSheetOp(small, { cellSize: "1024w", columns: 1, paths: [small, small, small, small, small, small], grayscale: true })).rejects.toThrow(/too large/);
    await expect(contactSheetOp(small, { columns: 0 })).rejects.toThrow(/columns/);
    const tooManyIds = Array.from({ length: CONTACT_MAX_CELLS + 1 }, (_, index) => `f${index}`);
    await expect(contactSheetOp(small, { frameIds: tooManyIds })).rejects.toThrow(/limited to 48/);
    await expect(contactSheetOp(small, { paths: Array(CONTACT_MAX_CELLS).fill(small) })).rejects.toThrow(/limited to 48/);
    await expect(contactSheetOp(small, { cellSize: "nope" })).rejects.toThrow();
    await expect(contactSheetOp(path.join(path.dirname(small), "none.design.json"))).rejects.toThrow();
  });

  it("writes outPath, overwriting unless overwrite is false", async () => {
    const file = await saved(multiFrameDoc(2));
    const out = path.join(path.dirname(file), "nested", "sheet.png");
    const first = await contactSheetOp(file, { outPath: out });
    expect(first.outPath).toBe(resolveRealPath(out));
    expect((await readFile(out)).subarray(0, 8)).toEqual(PNG_MAGIC);
    await writeFile(out, "old");
    await expect(contactSheetOp(file, { outPath: out, overwrite: false })).rejects.toThrow(ExportExistsError);
    expect(await readFile(out, "utf8")).toBe("old");
    await contactSheetOp(file, { outPath: out });
    expect((await stat(out)).size).toBeGreaterThan(100);
    await expect(contactSheetOp(file, { outPath: path.dirname(out) })).rejects.toThrow(/directory/);
  });
});
