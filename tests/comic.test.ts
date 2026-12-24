import { PNG } from "pngjs";
import { describe, expect, it } from "vitest";
import {
  addNodes,
  createEmptyDocument,
  detachInstance,
  findNode,
  firstFrame,
  updateNodes,
} from "../src/core/document.js";
import { syncInstances } from "../src/core/components.js";
import { exportCanvasBox } from "../src/core/export-bounds.js";
import { exportFramePngResult } from "../src/core/png.js";
import { shapePathD } from "../src/core/shapes.js";
import { frameToSvg } from "../src/core/svg.js";
import type { AddNodeInput, DesignDocument, GroupNode, PathNode } from "../src/core/types.js";
import { pngPixel } from "./helpers.js";

function docWith(nodes: AddNodeInput[], size = { width: 400, height: 300 }) {
  const { document, nodes: created } = addNodes(createEmptyDocument({ frame: { ...size, fill: "#ffffff" } }), nodes);
  return { doc: document, ids: created.map((node) => node.id) };
}

function render(doc: DesignDocument): Buffer {
  return exportFramePngResult(firstFrame(doc)).png;
}

function colorsIn(png: Buffer, x0: number, y0: number, x1: number, y1: number): Set<string> {
  const img = PNG.sync.read(png);
  const out = new Set<string>();
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const i = (y * img.width + x) * 4;
      out.add(`${img.data[i] >> 4},${img.data[i + 1] >> 4},${img.data[i + 2] >> 4}`);
    }
  }
  return out;
}

describe("pattern and noise fills", () => {
  it("dots draw both the mark color and the background", () => {
    const { doc } = docWith([
      { type: "rect", width: 400, height: 300, fill: { type: "pattern", kind: "dots", color: "#000000", background: "#ffd400", size: 20 } },
    ]);
    const colors = colorsIn(render(doc), 0, 0, 40, 40);
    expect(colors.has("0,0,0")).toBe(true);
    expect(colors.has("15,13,0")).toBe(true);
  });

  it("lines leave the background transparent when none is given", () => {
    const { doc } = docWith([{ type: "rect", width: 400, height: 300, fill: { type: "pattern", kind: "lines", color: "#ff0000", size: 20, angle: 0 } }]);
    const png = render(doc);
    expect(pngPixel(png, 10, 10)).toMatchObject({ r: 255, g: 0, b: 0 });
    expect(pngPixel(png, 10, 1)).toMatchObject({ r: 255, g: 255, b: 255 });
  });

  it("noise varies pixel values around the base color", () => {
    const { doc } = docWith([{ type: "rect", width: 400, height: 300, fill: { type: "noise", color: "#808080", amount: 0.8, scale: 2 } }]);
    const colors = colorsIn(render(doc), 50, 50, 90, 90);
    expect(colors.size).toBeGreaterThan(4);
  });

  it("rejects unknown pattern keys with a suggestion", () => {
    expect(() =>
      docWith([{ type: "rect", fill: { type: "pattern", kind: "dots", color: "#000000", sise: 4 } as never }]),
    ).toThrow(/Did you mean "size"/);
  });
});

describe("comic shapes", () => {
  it.each(["rays", "speedLines", "burst", "sparkle", "bubble"] as const)("%s builds a path inside the node", (kind) => {
    const { doc, ids } = docWith([{ type: "path", shape: { kind }, width: 200, height: 150, fill: "#000000" }]);
    const node = findNode(doc, ids[0]) as PathNode;
    expect(node.d.length).toBeGreaterThan(20);
    expect(node.shape?.kind).toBe(kind);
    expect(node.width).toBe(200);
    expect(frameToSvg(firstFrame(doc))).toContain(node.d.slice(0, 20));
  });

  it("is deterministic for the same seed", () => {
    const a = shapePathD({ kind: "burst", jitter: 0.5, seed: 9 }, 100, 100);
    const b = shapePathD({ kind: "burst", jitter: 0.5, seed: 9 }, 100, 100);
    const c = shapePathD({ kind: "burst", jitter: 0.5, seed: 10 }, 100, 100);
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });

  it("regenerates d on resize and drops shape when d is written by hand", () => {
    const { doc, ids } = docWith([{ type: "path", shape: { kind: "sparkle" }, width: 100, height: 100, fill: "#000000" }]);
    const resized = updateNodes(doc, [{ id: ids[0], patch: { width: 300 } }]);
    const node = findNode(resized, ids[0]) as PathNode;
    expect(node.d).toContain("300");
    const manual = updateNodes(resized, [{ id: ids[0], patch: { d: "M 0 0 L 10 10 L 0 10 Z" } }]);
    expect((findNode(manual, ids[0]) as PathNode).shape).toBeUndefined();
  });

  it("bubble tail reaches the tail point", () => {
    const { doc, ids } = docWith([
      { type: "path", x: 50, y: 20, shape: { kind: "bubble", tailX: 20, tailY: 220 }, width: 200, height: 120, fill: "#000000" },
    ]);
    const box = exportCanvasBox(firstFrame(doc), ids);
    expect(box.maxY).toBeCloseTo(20 + 220, 0);
  });

  it("rays fill a clip group edge to edge", () => {
    const { doc } = docWith([
      {
        type: "group",
        clip: true,
        children: [
          { type: "rect", width: 400, height: 300 },
          { type: "path", shape: { kind: "rays", count: 4, spread: 0.5 }, width: 400, height: 300, fill: "#ff0000" },
        ],
      },
    ]);
    const png = render(doc);
    // Straight up from the center is lit; the corner direction (45°) sits between rays.
    expect(pngPixel(png, 200, 5)).toMatchObject({ r: 255, g: 0 });
    expect(pngPixel(png, 395, 5)).toMatchObject({ r: 255, g: 255 });
  });
});

describe("widthProfile", () => {
  function inkHeightAt(png: Buffer, x: number): number {
    const img = PNG.sync.read(png);
    let n = 0;
    for (let y = 0; y < img.height; y += 1) if (img.data[(y * img.width + x) * 4] < 128) n += 1;
    return n;
  }

  it("tapers the stroke along its length", () => {
    const { doc } = docWith([
      { type: "path", x: 0, y: 150, d: "M 20 0 L 380 0", stroke: "#000000", strokeWidth: 40, widthProfile: [0.1, 1, 0.1] },
    ]);
    const png = render(doc);
    expect(inkHeightAt(png, 200)).toBeGreaterThan(36);
    expect(inkHeightAt(png, 30)).toBeLessThan(10);
  });

  it("export bounds use the widest point", () => {
    const { doc, ids } = docWith([
      { type: "path", x: 0, y: 150, d: "M 20 0 L 380 0", stroke: "#000000", strokeWidth: 40, widthProfile: [0.1, 2] },
    ]);
    // A flat line's own box is 1px tall; the stroke adds 2 × 40 / 2 × 2.
    expect(Math.abs(exportCanvasBox(firstFrame(doc), ids).height - 80)).toBeLessThanOrEqual(1);
  });
});

describe("components", () => {
  function withMaster() {
    const base = docWith([
      {
        type: "group",
        name: "hero",
        component: true,
        children: [
          { type: "rect", name: "body", width: 40, height: 60, fill: "#0000ff" },
          { type: "ellipse", name: "hat", y: -20, width: 40, height: 20, fill: "#ffff00" },
        ],
      },
    ]);
    const master = firstFrame(base.doc).children[0] as GroupNode;
    const placed = addNodes(base.doc, [
      { type: "group", x: 100, y: 100, instanceOf: master.id },
      { type: "group", x: 200, y: 100, instanceOf: master.id, overrides: { hat: { fill: "#ff0000" }, body: { visible: false } } },
    ]);
    const frame = firstFrame(placed.document);
    return { doc: placed.document, master, a: frame.children[1] as GroupNode, b: frame.children[2] as GroupNode };
  }

  it("instances copy the master children with prefixed, locked ids", () => {
    const { a, master } = withMaster();
    expect(a.children.map((child) => child.id)).toEqual(master.children.map((child) => `${a.id}~${child.id}`));
    expect(a.children.every((child) => child.locked)).toBe(true);
    expect(a.width).toBe(master.width);
  });

  it("sync keeps nested mutable data separate for each instance and the master", () => {
    const { doc, a, b } = withMaster();
    const master = firstFrame(doc).children[0] as GroupNode;
    master.children[0].effects = [{ type: "layerBlur", blur: 2 }];
    syncInstances(doc);
    a.children[0].effects!.length = 0;
    expect(master.children[0].effects).toHaveLength(1);
    expect(b.children[0].effects).toHaveLength(1);
  });

  it("overrides by name change one instance only", () => {
    const { a, b } = withMaster();
    const hat = (group: GroupNode) => group.children.find((child) => child.name === "hat") as { fill: string };
    expect(hat(a).fill).toBe("#ffff00");
    expect(hat(b).fill).toBe("#ff0000");
    expect(b.children.find((child) => child.name === "body")?.visible).toBe(false);
  });

  it("editing the master updates every instance in the same commit", () => {
    const { doc, master, a, b } = withMaster();
    const body = master.children[0];
    const next = updateNodes(doc, [{ id: body.id, patch: { fill: "#00ff00", width: 50 } }]);
    for (const id of [a.id, b.id]) {
      const copy = findNode(next, `${id}~${body.id}`) as { fill: string; width: number };
      expect(copy.fill).toBe("#00ff00");
      expect(copy.width).toBe(50);
    }
  });

  it("rejects overrides that match nothing", () => {
    const { doc, a } = withMaster();
    expect(() => updateNodes(doc, [{ id: a.id, patch: { overrides: { cap: { fill: "#000000" } } } }])).toThrow(/match no id or name/);
  });

  it("rejects bad override keys", () => {
    const { doc, a } = withMaster();
    expect(() => updateNodes(doc, [{ id: a.id, patch: { overrides: { hat: { fil: "#000000" } } } }])).toThrow(/fill/);
  });

  it("rejects override values that fail the node schema when syncing a loaded file", () => {
    const { doc, a } = withMaster();
    const loaded = structuredClone(doc);
    const instance = findNode(loaded, a.id) as GroupNode;
    instance.overrides = { hat: { width: '1"/><script>alert(1)</script><rect x="0' } };
    expect(() => syncInstances(loaded)).toThrow(/overrides\.hat on instance/);
  });

  it("detects component cycles", () => {
    const { doc, master } = withMaster();
    expect(() => addNodes(doc, [{ type: "group", instanceOf: master.id }], master.id)).toThrow(/cycle/);
  });

  it("detach keeps the look and unlocks the children", () => {
    const { doc, b } = withMaster();
    const next = detachInstance(doc, b.id);
    const group = findNode(next, b.id) as GroupNode;
    expect(group.instanceOf).toBeUndefined();
    expect(group.children.every((child) => !child.locked)).toBe(true);
    expect((group.children.find((child) => child.name === "hat") as { fill: string }).fill).toBe("#ff0000");
  });

  it("renders instances where they are placed", () => {
    const { doc } = withMaster();
    const png = render(doc);
    expect(pngPixel(png, 120, 130)).toMatchObject({ r: 0, g: 0, b: 255 });
    expect(pngPixel(png, 220, 90)).toMatchObject({ r: 255, g: 0, b: 0 });
  });
});
