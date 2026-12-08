import { readdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createDesign, type DesignOp } from "../src/core/create-design.js";
import { exportPngOp, exportSvgOp } from "../src/core/ops.js";
import { tempDir } from "./helpers.js";

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return { ...actual, rename: vi.fn(actual.rename) };
});

const DRAW: DesignOp[] = [
  { op: "create_document", frame: { width: 64, height: 64, fill: "#ffffff" } },
  { op: "add_nodes", nodes: [{ type: "rect", width: 32, height: 32, fill: "#ff0000" }] },
];

const actualRename = (await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises")).rename;

/** Let the first rename through and fail the second. */
function failSecondRename(error: Error) {
  vi.mocked(rename).mockImplementationOnce(actualRename).mockRejectedValueOnce(error);
}

afterEach(() => {
  vi.mocked(rename).mockReset();
});

describe("create_design writes all files or none", () => {
  it("makes missing output folders, like export_all", async () => {
    const dir = await tempDir();
    const file = path.join(dir, "icon.design.json");
    const png = path.join(dir, "out", "deep", "icon.png");
    const svg = path.join(dir, "svg", "icon.svg");
    const result = await createDesign(file, [...DRAW, { op: "export_png", outPath: png }, { op: "export_svg", outPath: svg }]);
    expect(result.saved).toBe(true);
    expect(result.error).toBeUndefined();
    expect((await readFile(png)).subarray(1, 4).toString()).toBe("PNG");
    expect(await readFile(svg, "utf8")).toContain("<svg");
    expect(JSON.parse(await readFile(file, "utf8")).pages).toHaveLength(1);
  });

  it("writes nothing when an output path cannot be written, and names the export op", async () => {
    const dir = await tempDir();
    const file = path.join(dir, "icon.design.json");
    const blocker = path.join(dir, "not-a-folder");
    await writeFile(blocker, "file");
    const result = await createDesign(file, [...DRAW, { op: "export_png", outPath: path.join(blocker, "icon.png") }]);
    // POSIX fails while checking the target (ENOTDIR), Windows while writing it (ENOENT); same result.
    expect(result.saved).toBe(false);
    expect(result.error).toMatchObject({ index: 2, op: "export_png" });
    expect(await readdir(dir)).toEqual(["not-a-folder"]);
  });

  it("puts old files back when a rename fails after others were replaced", async () => {
    const dir = await tempDir();
    const file = path.join(dir, "icon.design.json");
    const png = path.join(dir, "icon.png");
    expect((await createDesign(file, [...DRAW, { op: "export_png", outPath: png }])).saved).toBe(true);
    const oldDoc = await readFile(file, "utf8");
    const oldPng = await readFile(png);

    // The PNG is renamed first, then the document; fail the document.
    failSecondRename(new Error("EPERM: rename failed"));
    const result = await createDesign(file, [
      { op: "add_nodes", nodes: [{ type: "ellipse", width: 20, height: 20, fill: "#0000ff" }] },
      { op: "export_png", outPath: png },
    ]);
    expect(result).toMatchObject({ saved: false, error: { index: 0, op: "add_nodes", message: "EPERM: rename failed" } });
    expect(await readFile(file, "utf8")).toBe(oldDoc);
    expect((await readFile(png)).equals(oldPng)).toBe(true);
    expect((await readdir(dir)).sort()).toEqual(["icon.design.json", "icon.png"]);
  });

  it("removes new files when a later rename fails", async () => {
    const dir = await tempDir();
    const file = path.join(dir, "icon.design.json");
    failSecondRename(new Error("rename failed"));
    const result = await createDesign(file, [...DRAW, { op: "export_png", outPath: path.join(dir, "icon.png") }]);
    expect(result).toMatchObject({ saved: false, error: { index: 1, op: "add_nodes" } });
    expect(await readdir(dir)).toEqual([]);
  });
});

describe("export_png and export_svg", () => {
  it("make missing output folders", async () => {
    const dir = await tempDir();
    const file = path.join(dir, "icon.design.json");
    await createDesign(file, DRAW);
    await exportPngOp(file, path.join(dir, "a", "icon.png"));
    await exportSvgOp(file, path.join(dir, "b", "c", "icon.svg"));
    expect(await readdir(path.join(dir, "a"))).toEqual(["icon.png"]);
    expect(await readdir(path.join(dir, "b", "c"))).toEqual(["icon.svg"]);
  });
});
