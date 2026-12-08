import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { PNG } from "pngjs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { alignNodes, distributeNodes } from "../src/core/align.js";
import { addNodes, createEmptyDocument, findNode, firstFrame, groupNodes } from "../src/core/document.js";
import { ExportExistsError } from "../src/core/export-write.js";
import { saveDocumentFile } from "../src/core/io.js";
import { addNodesOp, createDocumentFile, exportPngOp, exportReviewOp, openDocumentFile, updateNodesOp } from "../src/core/ops.js";
import { lowContrastWarnings, textOverflowWarnings } from "../src/core/text-warnings.js";
import { measureFrameTexts } from "../src/core/text-measure.js";
import { drawnBoxInParent } from "../src/core/transform.js";
import { layoutWarnings } from "../src/core/warnings.js";
import { warningText } from "../src/editor/warning-text.js";
import type { AddNodeInput, DesignDocument, DesignNode, PlacedNodeInput } from "../src/core/types.js";
import { MCP, ROOT, tempDir } from "./helpers.js";

function docWith(nodes: AddNodeInput[], fill: string | null = "#ffffff"): { doc: DesignDocument; ids: string[] } {
  const { document, nodes: created } = addNodes(createEmptyDocument({ frame: { width: 1000, height: 500, fill } }), nodes);
  return { doc: document, ids: created.map((node) => node.id) };
}

function box(doc: DesignDocument, id: string) {
  return drawnBoxInParent(findNode(doc, id) as DesignNode)!;
}

describe("align_nodes", () => {
  it("aligns one node to the frame by its drawn box", () => {
    const { doc, ids } = docWith([{ type: "rect", x: 10, y: 20, width: 100, height: 50, rotation: 90 }]);
    const centered = alignNodes(doc, ids, "center");
    const b = box(centered, ids[0]);
    expect((b.minX + b.maxX) / 2).toBeCloseTo(500, 5);
    const right = alignNodes(doc, ids, "right");
    expect(box(right, ids[0]).maxX).toBeCloseTo(1000, 5);
    const bottom = alignNodes(doc, ids, "bottom");
    expect(box(bottom, ids[0]).maxY).toBeCloseTo(500, 5);
  });

  it("aligns several nodes to the selection, text by glyphs", () => {
    const { doc, ids } = docWith([
      { type: "rect", x: 100, y: 10, width: 300, height: 40 },
      { type: "text", content: "HI", fontSize: 80, x: 600, y: 200 },
    ]);
    measureFrameTexts(firstFrame(doc));
    const left = alignNodes(doc, ids, "left");
    expect(box(left, ids[1]).minX).toBeCloseTo(100, 1);
    const middle = alignNodes(doc, ids, "middle", "parent");
    for (const id of ids) {
      const b = box(middle, id);
      expect((b.minY + b.maxY) / 2).toBeCloseTo(250, 1);
    }
  });

  it("aligns within a group to the group box", () => {
    const { doc } = docWith([
      {
        type: "group",
        x: 100,
        y: 100,
        children: [
          { type: "rect", x: 0, y: 0, width: 400, height: 100 },
          { type: "rect", x: 0, y: 0, width: 50, height: 50, name: "dot" },
        ],
      },
    ]);
    const group = firstFrame(doc).children[0];
    const dot = group.type === "group" ? group.children[1] : null;
    const next = alignNodes(doc, [dot!.id], "right");
    expect(box(next, dot!.id).maxX).toBeCloseTo(400, 5);
  });

  it("rejects nodes with different parents", () => {
    const { doc, ids } = docWith([{ type: "rect" }, { type: "group", children: [{ type: "rect" }] }]);
    const group = firstFrame(doc).children[1];
    const child = group.type === "group" ? group.children[0].id : "";
    expect(() => alignNodes(doc, [ids[0], child], "left")).toThrow(/same parent/);
  });
});

describe("distribute_nodes", () => {
  it("evens the gaps and keeps the outer nodes", () => {
    const { doc, ids } = docWith([
      { type: "rect", x: 0, y: 0, width: 100, height: 50 },
      { type: "rect", x: 130, y: 0, width: 200, height: 50 },
      { type: "rect", x: 800, y: 0, width: 100, height: 50 },
    ]);
    const next = distributeNodes(doc, ids, "horizontal");
    const [a, b, c] = ids.map((id) => box(next, id));
    expect(a.minX).toBe(0);
    expect(c.maxX).toBe(900);
    expect(b.minX - a.maxX).toBeCloseTo(c.minX - b.maxX, 5);
  });

  it("packs with a fixed gap", () => {
    const { doc, ids } = docWith([
      { type: "rect", x: 0, y: 300, width: 40, height: 40 },
      { type: "rect", x: 0, y: 10, width: 40, height: 60 },
    ]);
    const next = distributeNodes(doc, ids, "vertical", 20);
    expect(box(next, ids[1]).minY).toBe(10);
    expect(box(next, ids[0]).minY).toBe(90);
  });
});

const STAR_D = "M140 0 L173 100 L280 100 L193 160 L226 266 L140 200 L54 266 L87 160 L0 100 L107 100 Z";

const ICON_NODES: PlacedNodeInput[] = [
  { type: "rect", name: "bg", width: 512, height: 512, cornerRadius: 112, fill: "#6c5ce7" },
  { type: "path", name: "star", d: STAR_D, fill: "#ffd34d", x: { center: "parent" }, y: 60 },
  { type: "text", name: "GO", content: "GO", fontSize: 96, fontWeight: 800, fill: "#ffffff", x: { center: "parent" }, y: { below: "star", gap: 16 } },
];

async function iconFile(): Promise<string> {
  const file = path.join(await tempDir(), "icon.design.json");
  await createDocumentFile(file, "icon", undefined, "Game icon 512");
  return file;
}

async function savedBox(file: string, id: string) {
  const doc = await openDocumentFile(file);
  return box(doc, id);
}

describe("x/y placements on add_nodes and update_nodes", () => {
  it("centers text by its glyph ink and stacks it below a sibling in one call", async () => {
    const file = await iconFile();
    const result = await addNodesOp(file, ICON_NODES);
    const [, star, go] = result.ids;
    const goBox = await savedBox(file, go.id);
    const starBox = await savedBox(file, star.id);
    expect(Math.abs((goBox.minX + goBox.maxX) / 2 - 256)).toBeLessThanOrEqual(1);
    expect(Math.abs((starBox.minX + starBox.maxX) / 2 - 256)).toBeLessThanOrEqual(1);
    expect(Math.abs(goBox.minY - (starBox.maxY + 16))).toBeLessThanOrEqual(1);
    const saved = findNode(await openDocumentFile(file), go.id)!;
    expect(go).toEqual({ id: go.id, parent: go.parent, type: "text", x: saved.x, y: saved.y, width: saved.width, height: saved.height });
    expect(go.width).toBeGreaterThan(96 * 0.5);
    expect(star).toMatchObject({ type: "path", width: 280, height: 266 });
  });

  it("keeps numeric x/y exactly as given", async () => {
    const file = await iconFile();
    const result = await addNodesOp(file, [
      { type: "rect", x: 10, y: 20, width: 30, height: 40 },
      { type: "text", x: 12, y: 80, content: "MCP" },
    ]);
    expect(result.ids.map(({ x, y }) => [x, y])).toEqual([
      [10, 20],
      [12, 80],
    ]);
  });

  it("aligns to a sibling edge and places above it", async () => {
    const file = await iconFile();
    const result = await addNodesOp(file, [
      { type: "rect", name: "base", x: 100, y: 300, width: 200, height: 50 },
      { type: "rect", name: "cap", width: 40, height: 20, x: { right: "base" }, y: { above: "base", gap: 10 } },
    ]);
    const cap = await savedBox(file, result.ids[1].id);
    expect(cap.maxX).toBeCloseTo(300, 5);
    expect(cap.maxY).toBeCloseTo(290, 5);
  });

  it("insets text ink from the parent edges with numeric left/right/top/bottom", async () => {
    const file = await iconFile();
    const text = { type: "text", content: "GO", fontSize: 96, fontWeight: 800 } as const;
    const result = await addNodesOp(file, [
      { ...text, x: { left: 16 }, y: { top: 370 } },
      { ...text, x: { right: 16 }, y: { bottom: 16 } },
      { ...text, x: 0, y: { top: "parent" } },
    ]);
    const [topLeft, bottomRight, aligned] = await Promise.all(result.ids.map((ref) => savedBox(file, ref.id)));
    expect(Math.abs(topLeft.minX - 16)).toBeLessThanOrEqual(1);
    expect(Math.abs(topLeft.minY - 370)).toBeLessThanOrEqual(1);
    expect(Math.abs(bottomRight.maxX - (512 - 16))).toBeLessThanOrEqual(1);
    expect(Math.abs(bottomRight.maxY - (512 - 16))).toBeLessThanOrEqual(1);
    expect(Math.abs(aligned.minY)).toBeLessThanOrEqual(1);
    await expect(addNodesOp(file, [{ type: "rect", width: 1, height: 1, y: { top: 4, gap: 2 } } as never])).rejects.toThrow(/gap works only with below\/above/);
    await expect(addNodesOp(file, [{ type: "rect", width: 1, height: 1, y: { top: Infinity } }])).rejects.toThrow(/top offset must be a finite number/);
    await expect(addNodesOp(file, [{ type: "rect", width: 1, height: 1, y: { middle: 4 } } as never])).rejects.toThrow(/middle must be "parent" or a sibling name, got 4/);
  });

  it("resolves sibling chains in dependency order, whatever the input order", async () => {
    const file = await iconFile();
    const result = await addNodesOp(file, [
      { type: "rect", name: "c", width: 10, height: 10, x: 0, y: { below: "b", gap: 5 } },
      { type: "rect", name: "b", width: 10, height: 10, x: 0, y: { below: "a", gap: 5 } },
      { type: "rect", name: "a", width: 10, height: 10, x: 0, y: { top: "parent" } },
    ]);
    expect(result.ids.map((ref) => ref.y)).toEqual([30, 15, 0]);
  });

  it("rejects unknown references, cycles, and other shapes", async () => {
    const file = await iconFile();
    await expect(addNodesOp(file, [{ type: "rect", width: 1, height: 1, x: { center: "nope" } }])).rejects.toThrow(/no sibling has that name/);
    await expect(
      addNodesOp(file, [
        { type: "rect", name: "a", width: 1, height: 1, y: { below: "b", gap: 0 } },
        { type: "rect", name: "b", width: 1, height: 1, y: { below: "a", gap: 0 } },
      ]),
    ).rejects.toThrow(/Placement cycle/);
    await expect(addNodesOp(file, [{ type: "rect", width: 1, height: 1, x: { middle: "parent" } } as never])).rejects.toThrow(/middle is for y/);
    await expect(addNodesOp(file, [{ type: "rect", width: 1, height: 1, y: { below: "parent", gap: 4 } }])).rejects.toThrow(/not "parent"/);
    expect((await openDocumentFile(file)).pages[0].frames[0].children).toHaveLength(0);
  });

  it("says what is wrong with a bad y placement and shows the accepted forms", async () => {
    const file = await iconFile();
    const cases: Array<[unknown, RegExp]> = [
      [{ below: "star", gap: "16" }, /gap must be a number, got "16"/],
      [{ center: "parent" }, /center is for x; y takes middle\|top\|bottom\|below\|above/],
      [{ gap: 16 }, /gap needs below or above/],
      [{ below: "star" }, /below needs a number gap/],
      [{ middle: "parent", gap: 8 }, /gap works only with below\/above/],
    ];
    for (const [y, problem] of cases) {
      const added = addNodesOp(file, [{ type: "rect", width: 1, height: 1, y } as never]);
      await expect(added).rejects.toThrow(problem);
      await expect(added).rejects.toThrow('Use y: 120 | y: {middle: "parent"}');
    }
    await expect(
      addNodesOp(file, [
        { type: "ellipse", name: "star", width: 10, height: 10 },
        { type: "rect", width: 1, height: 1, y: { below: "starr", gap: 4 } },
      ]),
    ).rejects.toThrow(/"starr": no sibling has that name or id \(siblings: star\)/);
  });

  it("update_nodes takes flat keys like patch, and placements", async () => {
    const flatFile = await iconFile();
    const patchFile = await iconFile();
    const [flat, patched] = await Promise.all(
      [flatFile, patchFile].map((file) => addNodesOp(file, [{ type: "text", content: "GO", fontSize: 60, x: 10, y: 10 }])),
    );
    const flatResult = await updateNodesOp(flatFile, [{ id: flat.ids[0].id, x: 40, fontWeight: 800 }]);
    const patchResult = await updateNodesOp(patchFile, [{ id: patched.ids[0].id, patch: { x: 40, fontWeight: 800 } }]);
    const strip = (node: DesignNode | undefined) => ({ ...node, id: "" });
    expect(strip(findNode(await openDocumentFile(flatFile), flat.ids[0].id))).toEqual(
      strip(findNode(await openDocumentFile(patchFile), patched.ids[0].id)),
    );
    expect({ ...flatResult.ids[0], id: "", parent: "" }).toEqual({ ...patchResult.ids[0], id: "", parent: "" });
    await expect(updateNodesOp(flatFile, [{ id: flat.ids[0].id, patch: { x: 1 }, y: 2 }])).rejects.toThrow(/inside patch/);

    await updateNodesOp(flatFile, [{ id: flat.ids[0].id, x: { center: "parent" }, y: { middle: "parent" } }]);
    const centered = await savedBox(flatFile, flat.ids[0].id);
    expect(Math.abs((centered.minX + centered.maxX) / 2 - 256)).toBeLessThanOrEqual(1);
    expect(Math.abs((centered.minY + centered.maxY) / 2 - 256)).toBeLessThanOrEqual(1);
  });
});

function iconWarnings(nodes: AddNodeInput[]) {
  const { document, nodes: created } = addNodes(createEmptyDocument({ frame: { width: 512, height: 512, fill: null } }), nodes);
  const frame = firstFrame(document);
  measureFrameTexts(frame);
  return { warnings: layoutWarnings(frame).filter((w) => w.code === "near_edge" || w.code === "off_center"), ids: created.map((n) => n.id) };
}

const BG: AddNodeInput = { type: "rect", width: 512, height: 512, cornerRadius: 112, fill: "#6c5ce7" };
const STAR: AddNodeInput = { type: "path", d: STAR_D, x: 116, y: 60, fill: "#ffd34d" };

describe("layout warnings with a full-frame background", () => {
  it("a background alone (full or 92%+ of the frame) gives no near_edge or off_center", () => {
    expect(iconWarnings([BG]).warnings).toEqual([]);
    expect(iconWarnings([{ type: "rect", x: 10, y: 10, width: 492, height: 492, fill: "#000000" }]).warnings).toEqual([]);
  });

  it("flags GO 28px left of center under a centered star, and only GO", () => {
    const probe = firstFrame(
      addNodes(createEmptyDocument({ frame: { width: 512, height: 512 } }), [{ type: "text", content: "GO", fontSize: 96, fontWeight: 800 }])
        .document,
    );
    measureFrameTexts(probe);
    const goBox = drawnBoxInParent(probe.children[0])!;
    const centerX = 256 - (goBox.minX + goBox.maxX) / 2;
    const { warnings, ids } = iconWarnings([
      BG,
      STAR,
      { type: "text", content: "GO", fontSize: 96, fontWeight: 800, x: round(centerX - 28), y: 340 },
    ]);
    expect(warnings).toHaveLength(1);
    const [warning] = warnings;
    if (warning.code !== "off_center") throw new Error("expected off_center");
    expect(warning.id).toBe(ids[2]);
    expect(warning.dx).toBeCloseTo(28, 0);
    expect(warning.dy).toBe(0);
    expect(warning.suggest).toEqual({ id: ids[2], patch: { x: expect.closeTo(round(centerX), 0) } });
    expect(warningText(warning)).toBe("Off center — move 28px right");
  });

  it("does not flag clearly left-aligned text", () => {
    const { warnings } = iconWarnings([BG, STAR, { type: "text", content: "GO", fontSize: 96, x: 40, y: 340 }]);
    expect(warnings).toEqual([]);
  });

  it("still warns for edge-hugging content without a background", () => {
    const codes = iconWarnings([{ type: "rect", x: 0, y: 0, width: 80, height: 80 }]).warnings.map((w) => w.code);
    expect(codes).toEqual(["near_edge", "off_center"]);
  });
});

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

describe("text warnings", () => {
  it("text_overflow reports how far text crosses the frame edge, stroke included", () => {
    const { doc, ids } = docWith([
      { type: "text", content: "OVERFLOWING", fontSize: 120, fontWeight: 900, x: 700, y: 20, stroke: "#000000", strokeWidth: 20 },
      { type: "text", content: "fine", fontSize: 40, x: 50, y: 300 },
    ]);
    const frame = firstFrame(doc);
    measureFrameTexts(frame);
    const warnings = textOverflowWarnings(frame);
    expect(warnings).toHaveLength(1);
    const warning = warnings[0];
    expect(warning.code).toBe("text_overflow");
    if (warning.code !== "text_overflow") return;
    expect(warning.id).toBe(ids[0]);
    expect(warning.overflow.right).toBeGreaterThan(100);
    expect(warning.overflow.left).toBe(0);
  });

  it("low_contrast flags light text on a light background", () => {
    const { doc, ids } = docWith([
      { type: "rect", width: 1000, height: 500, fill: "#fff6c8" },
      { type: "text", content: "PALE", fontSize: 100, fill: "#ffe680", x: 50, y: 50 },
      { type: "text", content: "OUTLINED", fontSize: 100, fill: "#ffe680", stroke: "#1b1033", strokeWidth: 12, x: 50, y: 250 },
    ]);
    const frame = firstFrame(doc);
    measureFrameTexts(frame);
    const warnings = lowContrastWarnings(frame);
    expect(warnings.map((w) => (w.code === "low_contrast" ? w.id : ""))).toEqual([ids[1]]);
    const w = warnings[0];
    if (w.code !== "low_contrast") throw new Error("expected low_contrast");
    expect(w.ratio).toBeLessThan(1.5);
    expect(w.background).toBe("#fff6c8");
  });

  it("samples what is behind the text, not the frame fill", () => {
    const { doc } = docWith(
      [
        { type: "rect", width: 1000, height: 500, fill: "#101010" },
        { type: "text", content: "WHITE", fontSize: 100, fill: "#ffffff", x: 50, y: 50 },
      ],
      "#ffffff",
    );
    const frame = firstFrame(doc);
    measureFrameTexts(frame);
    expect(lowContrastWarnings(frame)).toEqual([]);
  });

  it("low_contrast samples each text's own background when texts overlap shapes, shadows, and each other", () => {
    const text = (content: string, x: number, y: number, fill: string, extra: Partial<AddNodeInput> = {}): AddNodeInput => ({
      type: "text",
      name: content,
      content,
      x,
      y,
      fontSize: 24,
      fontWeight: 700,
      fill,
      ...extra,
    } as AddNodeInput);
    const added = addNodes(createEmptyDocument({ frame: { width: 320, height: 220, fill: "#ffffff" } }), [
      { type: "rect", x: 0, y: 0, width: 150, height: 220, fill: "#222222" },
      text("Dark", 10, 10, "#333333"),
      text("Ink", 14, 16, "#444444"),
      text("Light", 170, 10, "#eeeeee"),
      text("Over", 10, 60, "#ffffff"),
      { type: "rect", x: 0, y: 150, width: 320, height: 70, fill: "#f0f0f0" },
      text("Pale", 20, 160, "#dddddd"),
      text("Shade", 170, 60, "#222222", { effects: [{ type: "dropShadow", x: 0, y: 6, blur: 4, color: "#000000", opacity: 1 }] }),
      text("Top", 176, 72, "#ffffff"),
      text("Grouped", 170, 110, "#cccccc"),
      text("Next", 180, 116, "#bbbbbb"),
    ]);
    const frame = firstFrame(groupNodes(added.document, [added.nodes[9].id, added.nodes[10].id]).document);
    measureFrameTexts(frame);
    const name = (id: string) => added.nodes.find((node) => node.id === id)?.name;
    // Values from the renderer that drew the frame once per text (before renders were shared).
    expect(
      lowContrastWarnings(frame).map((w) => (w.code === "low_contrast" ? [name(w.id), w.background, w.ratio] : [])),
    ).toEqual([
      ["Dark", "#222222", 1.26],
      ["Ink", "#282828", 1.52],
      ["Light", "#ffffff", 1.16],
      ["Pale", "#f0f0f0", 1.19],
      ["Top", "#aeaeae", 2.23],
      ["Grouped", "#ffffff", 1.61],
      ["Next", "#ededed", 1.64],
    ]);
  });

  it("export checks the output path before drawing", async () => {
    const dir = await tempDir();
    const file = path.join(dir, "w.design.json");
    const out = path.join(dir, "w.png");
    await saveDocumentFile(file, docWith([{ type: "rect", width: 10, height: 10 }]).doc);
    await writeFile(out, "old");
    // A missing frame would fail while drawing; the existing file is reported first.
    await expect(exportPngOp(file, out, { overwrite: false, frameId: "missing" })).rejects.toThrow(ExportExistsError);
  });

  it("export_png returns the new warnings", async () => {
    const dir = await tempDir();
    const file = path.join(dir, "w.design.json");
    await saveDocumentFile(file, docWith([{ type: "text", content: "GHOST", fontSize: 90, fill: "#f4f4f4", x: 50, y: 50 }]).doc);
    const result = await exportPngOp(file, path.join(dir, "w.png"));
    expect(result.warnings.some((w) => w.code === "low_contrast")).toBe(true);
  });
});

describe("export_review", () => {
  it("lays out sizes side by side plus grayscale and writes the sheet", async () => {
    const dir = await tempDir();
    const file = path.join(dir, "r.design.json");
    const doc = createEmptyDocument({ frame: { width: 1920, height: 1080, fill: "#ff0000" } });
    await saveDocumentFile(file, doc);
    const out = path.join(dir, "review.png");
    const result = await exportReviewOp(file, { sizes: ["320w", "160w"], outPath: out });
    expect(result.items.map((item) => item.label)).toEqual(["320w · 320×180", "160w · 160×90", "160w gray"]);
    expect(existsSync(out)).toBe(true);
    const png = PNG.sync.read(result.png);
    expect(png.width).toBe(result.width);
    expect(result.width).toBe(24 + 320 + 24 + 160 + 24 + 160 + 24);
    // gray copy: last tile center is gray, not red
    const x = result.width - 24 - 80;
    const y = result.height - 24 - 45;
    const i = (y * png.width + x) * 4;
    expect(Math.abs(png.data[i] - png.data[i + 1])).toBeLessThan(4);
    const xr = 24 + 160;
    const ir = (y * png.width + xr) * 4;
    expect(png.data[ir]).toBeGreaterThan(200);
    expect(png.data[ir + 1]).toBeLessThan(40);
  });
});

describe("MCP layout tools", () => {
  let client: Client;
  beforeAll(async () => {
    const transport = new StdioClientTransport({ command: "npx", args: ["tsx", MCP], cwd: ROOT, stderr: "pipe" });
    client = new Client({ name: "local-design-test", version: "0.0.0" });
    await client.connect(transport);
  });
  afterAll(async () => {
    await client.close();
  });

  it("align_nodes, distribute_nodes, and export_review (image content)", async () => {
    const dir = await tempDir();
    const file = path.join(dir, "m.design.json");
    const { doc, ids } = docWith([
      { type: "rect", x: 0, y: 0, width: 50, height: 50 },
      { type: "rect", x: 100, y: 0, width: 50, height: 50 },
      { type: "rect", x: 500, y: 0, width: 50, height: 50 },
    ]);
    await saveDocumentFile(file, doc);
    const aligned = (await client.callTool({ name: "align_nodes", arguments: { path: file, ids, align: "middle", relativeTo: "parent" } })) as {
      isError?: boolean;
    };
    expect(aligned.isError).toBeFalsy();
    const distributed = (await client.callTool({ name: "distribute_nodes", arguments: { path: file, ids, axis: "horizontal" } })) as {
      isError?: boolean;
    };
    expect(distributed.isError).toBeFalsy();
    const review = (await client.callTool({ name: "export_review", arguments: { path: file, sizes: ["200w"] } })) as {
      content: Array<{ type: string; data?: string; mimeType?: string; text?: string }>;
    };
    const image = review.content.find((item) => item.type === "image");
    expect(image?.mimeType).toBe("image/png");
    expect(Buffer.from(image!.data!, "base64").subarray(1, 4).toString()).toBe("PNG");
    const summary = JSON.parse(review.content.find((item) => item.type === "text")!.text!);
    expect(summary.items).toHaveLength(2);
  });
});
