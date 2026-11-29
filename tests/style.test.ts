import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { syncDocument } from "../src/core/components.js";
import {
  addFrame,
  addNodes,
  createEmptyDocument,
  findNode,
  firstFrame,
  listFrames,
  setStyle,
  updateNodes,
} from "../src/core/document.js";
import { loadDocumentFile, saveDocumentFile, serializeDocument } from "../src/core/io.js";
import { exportPngOp, exportSvgOp, getStyleOp, setStyleOp, updateNodesOp } from "../src/core/ops.js";
import { parseDocument } from "../src/core/schema.js";
import { styleUsage, syncStyle } from "../src/core/style.js";
import type { DesignDocument, DesignNode, GroupNode, OuterGlowEffect } from "../src/core/types.js";
import { apiFetch, listenApi, pngPixel, ROOT, tempDir } from "./helpers.js";

const BRAND = "#ff3366";
const INK = "#1b1b2f";

function styled(): DesignDocument {
  const doc = createEmptyDocument({ name: "Set", frame: { width: 64, height: 64, fill: "#ffffff" } });
  return setStyle(doc, {
    colors: { brand: BRAND, ink: INK, accent: "#22aa55" },
    outlines: { thick: { width: 6, color: "ink" }, thin: { width: 2, color: "#000000" } },
    glows: { soft: { color: "brand", blur: 10, spread: 2, opacity: 0.5 } },
  }).document;
}

function node<T extends DesignNode = DesignNode>(doc: DesignDocument, id: string): T {
  const found = findNode(doc, id);
  if (!found) throw new Error(`missing ${id}`);
  return found as T;
}

describe("style tokens: resolution", () => {
  it("writes fill and stroke tokens into every node type that has them", () => {
    const doc = styled();
    const { document, nodes } = addNodes(doc, [
      { type: "rect", width: 10, height: 10, use: { fill: "brand", stroke: "ink" } },
      { type: "ellipse", width: 10, height: 10, use: { fill: "brand", stroke: "ink" } },
      { type: "path", d: "M 0 0 L 10 10 L 0 10 Z", use: { fill: "brand", stroke: "ink" } },
      { type: "text", content: "A", use: { fill: "brand", stroke: "ink" } },
      { type: "line", x2: 10, y2: 10, use: { stroke: "ink" } },
      { type: "image", src: "data:image/png;base64,iVBORw0KGgo=", width: 4, height: 4, use: { stroke: "ink" } },
    ]);
    for (const created of nodes) {
      const got = node(document, created.id) as DesignNode & { fill: unknown; stroke: unknown };
      if (created.type !== "line" && created.type !== "image") expect(got.fill).toBe(BRAND);
      expect(got.stroke).toBe(INK);
    }
  });

  it("outline sets group outline stroke and width, keeping other outline fields", () => {
    const doc = styled();
    const { document, nodes } = addNodes(doc, [
      { type: "group", use: { outline: "thick" }, children: [{ type: "rect", width: 10, height: 10 }] },
      {
        type: "group",
        outline: { stroke: "#ffffff", strokeWidth: 1, detail: true, detailWidth: 3, strokeLineJoin: "round" },
        use: { outline: "thick" },
        children: [{ type: "rect", width: 10, height: 10 }],
      },
      { type: "rect", width: 10, height: 10, use: { outline: "thin" } },
    ]);
    const created = node<GroupNode>(document, nodes[0].id);
    expect(created.outline).toMatchObject({ stroke: INK, strokeWidth: 6 });
    expect(node<GroupNode>(document, nodes[1].id).outline).toEqual({
      stroke: INK,
      strokeWidth: 6,
      detail: true,
      detailWidth: 3,
      strokeLineJoin: "round",
    });
    expect(node(document, nodes[2].id)).toMatchObject({ stroke: "#000000", strokeWidth: 2 });
  });

  it("glow replaces the first outerGlow and appends when there is none", () => {
    const doc = styled();
    const { document, nodes } = addNodes(doc, [
      {
        type: "rect",
        effects: [
          { type: "dropShadow", x: 1, y: 1, blur: 2, color: "#000000" },
          { type: "outerGlow", blur: 1, color: "#00ff00" },
          { type: "outerGlow", blur: 3, color: "#0000ff" },
        ],
        use: { glow: "soft" },
      },
      { type: "rect", effects: [{ type: "dropShadow", x: 1, y: 1, blur: 2, color: "#000000" }], use: { glow: "soft" } },
    ]);
    const glow: OuterGlowEffect = { type: "outerGlow", blur: 10, spread: 2, color: BRAND, opacity: 0.5 };
    const first = node(document, nodes[0].id).effects!;
    expect(first.map((effect) => effect.type)).toEqual(["dropShadow", "outerGlow", "outerGlow"]);
    expect(first[1]).toEqual(glow);
    expect(first[2]).toMatchObject({ color: "#0000ff" });
    expect(node(document, nodes[1].id).effects).toEqual([
      { type: "dropShadow", x: 1, y: 1, blur: 2, spread: 0, color: "#000000", opacity: 1 },
      glow,
    ]);
  });

  it("rejects bindings a node type cannot take", () => {
    const doc = styled();
    expect(() => addNodes(doc, [{ type: "line", use: { fill: "brand" } }])).toThrow(/line nodes have no fill/);
    expect(() => addNodes(doc, [{ type: "group", use: { stroke: "ink" } }])).toThrow(/use outline for groups/);
    expect(() => addNodes(doc, [{ type: "rect", use: { stroke: "ink", outline: "thin" } }])).toThrow(/keep one/);
  });
});

describe("style tokens: editing", () => {
  it("detaches a binding when its property is patched without use, and keeps the value", () => {
    const doc = styled();
    const { document, nodes } = addNodes(doc, [{ type: "rect", use: { fill: "brand", stroke: "ink", glow: "soft" } }]);
    const id = nodes[0].id;
    let next = updateNodes(document, [{ id, patch: { fill: "#00ff00" } }]);
    expect(node(next, id)).toMatchObject({ fill: "#00ff00", use: { stroke: "ink", glow: "soft" } });
    next = setStyle(next, { colors: { brand: "#123456" } }).document;
    expect(node(next, id)).toMatchObject({ fill: "#00ff00" });

    next = updateNodes(next, [{ id, patch: { effects: [] } }]);
    expect(node(next, id).use).toEqual({ stroke: "ink" });
    expect(node(next, id).effects).toEqual([]);

    // A patch that names the key in use keeps (or changes) the binding.
    next = updateNodes(next, [{ id, patch: { fill: "#000000", use: { fill: "accent" } } }]);
    expect(node(next, id)).toMatchObject({ fill: "#22aa55", use: { fill: "accent", stroke: "ink" } });
  });

  it("use {key: null} unbinds and keeps the value; use null unbinds all", () => {
    const doc = styled();
    const { document, nodes } = addNodes(doc, [{ type: "rect", use: { fill: "brand", stroke: "ink" } }]);
    const id = nodes[0].id;
    let next = updateNodes(document, [{ id, patch: { use: { fill: null } } }]);
    expect(node(next, id)).toMatchObject({ fill: BRAND, use: { stroke: "ink" } });
    next = updateNodes(next, [{ id, patch: { use: null } }]);
    expect(node(next, id).use).toBeUndefined();
    expect(node(next, id)).toMatchObject({ fill: BRAND, stroke: INK });
    expect(serializeDocument(next)).not.toContain('"use"');
  });

  it("patching a group outline detaches the outline binding", () => {
    const doc = styled();
    const { document, nodes } = addNodes(doc, [{ type: "group", use: { outline: "thick" }, children: [{ type: "rect" }] }]);
    const next = updateNodes(document, [{ id: nodes[0].id, patch: { outline: { stroke: "#ff0000", strokeWidth: 3 } } }]);
    expect(node<GroupNode>(next, nodes[0].id).use).toBeUndefined();
    expect(node<GroupNode>(next, nodes[0].id).outline).toMatchObject({ stroke: "#ff0000", strokeWidth: 3 });
  });

  it("errors on a binding to a missing token and lists the node ids", () => {
    const doc = styled();
    expect(() => addNodes(doc, [{ type: "rect", use: { fill: "nope" } }])).toThrow(
      /Missing style tokens: color "nope" \(used by rect_[a-z0-9]+\)/,
    );
    const { document, nodes } = addNodes(doc, [{ type: "rect", use: { fill: "brand" } }, { type: "ellipse", use: { fill: "brand" } }]);
    const loaded = structuredClone(document);
    delete loaded.style!.colors!.brand;
    expect(() => syncStyle(loaded)).toThrow(`color "brand" (used by glow "soft", ${nodes[0].id}, ${nodes[1].id})`);
  });

  it("refuses to delete a token that nodes or other tokens still use", () => {
    const doc = styled();
    const { document, nodes } = addNodes(doc, [{ type: "rect", use: { fill: "accent" } }, { type: "rect", use: { fill: "accent" } }]);
    expect(() => setStyle(document, { colors: { accent: null } })).toThrow(
      `Cannot delete style tokens: color "accent" is used by ${nodes[0].id}, ${nodes[1].id}`,
    );
    expect(() => setStyle(document, { colors: { ink: null } })).toThrow(/color "ink" is used by outline "thick"/);
    const unbound = updateNodes(document, nodes.map((item) => ({ id: item.id, patch: { use: null } })));
    const next = setStyle(unbound, { colors: { accent: null } }).document;
    expect(next.style?.colors).not.toHaveProperty("accent");
  });

  it("omits an emptied style and leaves documents without tokens byte-identical", async () => {
    const plain = createEmptyDocument("Plain");
    const withToken = setStyle(plain, { colors: { brand: BRAND } }).document;
    const emptied = setStyle(withToken, { colors: { brand: null } }).document;
    expect(emptied.style).toBeUndefined();
    expect(serializeDocument(emptied)).not.toContain('"style"');

    for (const file of ["docs/demo.design.json", "fixtures/render.design.json"]) {
      const raw = await readFile(path.join(ROOT, file), "utf8");
      const parsed = parseDocument(JSON.parse(raw));
      const before = serializeDocument(parsed);
      expect(serializeDocument(syncDocument(parseDocument(JSON.parse(raw))))).toBe(before);
      expect(before).not.toMatch(/"style"|"use"/);
    }
    const dir = await tempDir("ld-style-bytes-");
    const file = path.join(dir, "old.design.json");
    const raw = await readFile(path.join(ROOT, "docs/demo.design.json"), "utf8");
    await writeFile(file, raw);
    const frame = listFrames(await loadDocumentFile(file))[0].frame;
    await updateNodesOp(file, [{ id: frame.children[0].id, patch: { name: frame.children[0].name } }]);
    const saved = await readFile(file, "utf8");
    expect(saved).not.toMatch(/"style"|"use"/);
  });
});

describe("style tokens: components and frames", () => {
  it("instances copy bound masters; overrides can detach or rebind", () => {
    let doc = styled();
    const master = addNodes(doc, [
      { type: "group", name: "Master", component: true, children: [{ type: "rect", name: "body", use: { fill: "brand" } }] },
    ]);
    doc = master.document;
    const masterNode = node<GroupNode>(doc, master.nodes[0].id);
    const body = masterNode.children[0];
    const added = addNodes(doc, [
      { type: "group", instanceOf: masterNode.id },
      { type: "group", instanceOf: masterNode.id, overrides: { body: { fill: "#000000" } } },
      { type: "group", instanceOf: masterNode.id, overrides: { body: { use: { fill: "accent" } } } },
    ]);
    doc = added.document;
    const [plain, detached, rebound] = added.nodes.map((item) => `${item.id}~${body.id}`);
    expect(node(doc, plain)).toMatchObject({ fill: BRAND });
    expect(node(doc, detached)).toMatchObject({ fill: "#000000" });
    expect(node(doc, rebound)).toMatchObject({ fill: "#22aa55" });

    const { document, changed } = setStyle(doc, { colors: { brand: "#0000ff" } });
    expect(node(document, body.id)).toMatchObject({ fill: "#0000ff" });
    expect(node(document, plain)).toMatchObject({ fill: "#0000ff" });
    expect(node(document, detached)).toMatchObject({ fill: "#000000" });
    expect(node(document, rebound)).toMatchObject({ fill: "#22aa55" });
    expect(changed).toEqual(expect.arrayContaining([body.id, plain]));
    expect(changed).not.toContain(detached);
  });

  it("a token change updates bound nodes in every frame and reports their ids", () => {
    let doc = styled();
    doc = addFrame(doc, { name: "Two", width: 64, height: 64 }).document;
    const [one, two] = listFrames(doc).map((item) => item.frame.id);
    const a = addNodes(doc, [{ type: "rect", use: { fill: "brand" } }], one);
    const b = addNodes(a.document, [{ type: "ellipse", use: { fill: "brand" } }, { type: "rect", fill: "#999999" }], two);
    const { document, changed } = setStyle(b.document, { colors: { brand: "#00ccff" } });
    expect(changed.sort()).toEqual([a.nodes[0].id, b.nodes[0].id].sort());
    expect(node(document, a.nodes[0].id)).toMatchObject({ fill: "#00ccff" });
    expect(node(document, b.nodes[0].id)).toMatchObject({ fill: "#00ccff" });
    expect(styleUsage(document).colors.brand.sort()).toEqual([a.nodes[0].id, b.nodes[0].id].sort());
  });

  it("exported PNG and SVG follow a token change", async () => {
    const dir = await tempDir("ld-style-export-");
    const file = path.join(dir, "icons.design.json");
    let doc = createEmptyDocument({ name: "Icons", frame: { width: 32, height: 32, fill: "#ffffff" } });
    doc = setStyle(doc, { colors: { brand: "#ff0000" } }).document;
    doc = addNodes(doc, [{ type: "rect", x: 0, y: 0, width: 32, height: 32, use: { fill: "brand" } }]).document;
    await saveDocumentFile(file, doc);

    const render = async (tag: string) => {
      const png = path.join(dir, `${tag}.png`);
      const svg = path.join(dir, `${tag}.svg`);
      await exportPngOp(file, png);
      await exportSvgOp(file, svg);
      return { pixel: pngPixel(await readFile(png), 16, 16), svg: await readFile(svg, "utf8") };
    };
    const before = await render("before");
    expect(before.pixel).toMatchObject({ r: 255, g: 0, b: 0 });
    expect(before.svg).toContain("#ff0000");

    const result = await setStyleOp(file, { colors: { brand: "#0000ff" } });
    expect(result.changed).toEqual([firstFrame(doc).children[0].id]);
    const after = await render("after");
    expect(after.pixel).toMatchObject({ r: 0, g: 0, b: 255 });
    expect(after.svg).toContain("#0000ff");
    expect(after.svg).not.toContain("#ff0000");

    // A hand-edited token in the file is resolved at export time too.
    const raw = JSON.parse(await readFile(file, "utf8")) as DesignDocument;
    raw.style!.colors!.brand = "#00ff00";
    await writeFile(file, JSON.stringify(raw));
    const edited = await render("edited");
    expect(edited.pixel).toMatchObject({ r: 0, g: 255, b: 0 });
    expect(edited.svg).toContain("#00ff00");

    const style = await getStyleOp(file);
    expect(style).toMatchObject({ colors: { brand: { value: "#00ff00", nodes: [firstFrame(doc).children[0].id] } } });
  });
});

describe("style tokens: validation and security", () => {
  it("lists usage and missing tokens in linear time with short errors on huge documents", () => {
    const doc = addNodes(createEmptyDocument("Big"), [{ type: "rect" }]).document;
    const frame = firstFrame(doc);
    const template = frame.children[0];
    const count = 60_000;
    // fill and stroke both name "ink": each node must still be listed once.
    frame.children = Array.from({ length: count }, (_, index) => ({ ...template, id: `n${index}`, use: { fill: "ink", stroke: "ink" } }));
    const usageStarted = performance.now();
    const usage = styleUsage(doc);
    expect(performance.now() - usageStarted).toBeLessThan(1000);
    expect(usage.colors.ink).toHaveLength(count);
    expect(usage.colors.ink.slice(0, 2)).toEqual(["n0", "n1"]);
    let message = "";
    const resolveStarted = performance.now();
    try {
      syncStyle(doc);
    } catch (error) {
      message = (error as Error).message;
    }
    expect(performance.now() - resolveStarted).toBeLessThan(1000);
    expect(message).toMatch(/^Missing style tokens: color "ink" \(used by n0, n1, .*, n9, … 59990 more\)/);
    expect(message.length).toBeLessThan(300);
  });

  it("rejects prototype-like and malformed token names", () => {
    const doc = createEmptyDocument("S");
    for (const name of ["__proto__", "constructor", "prototype", "Brand", "1st", "a b", "x".repeat(33), ""]) {
      expect(() => setStyle(doc, { colors: { [name]: "#ffffff" } }), name).toThrow(/token name/);
    }
    const viaJson = JSON.parse('{"colors":{"__proto__":"#ffffff"}}');
    expect(() => setStyle(doc, viaJson)).toThrow(/token name "__proto__"/);
    const rawDoc = { ...createEmptyDocument("S"), style: { colors: { constructor: "#ffffff" } } };
    expect(() => parseDocument(JSON.parse(JSON.stringify(rawDoc)))).toThrow(/reserved/);
    expect(() => addNodes(doc, [{ type: "rect", use: { fill: "__proto__" } }])).toThrow(/token name|Missing style tokens/);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it("validates token colors like paints, so nothing reaches SVG unescaped", () => {
    const doc = createEmptyDocument("S");
    for (const color of ['#fff" onload="alert(1)', "red", "#12345", "url(#x)", "#ffffffff00"]) {
      expect(() => setStyle(doc, { colors: { brand: color } }), color).toThrow(/#RGB/);
    }
    expect(() => setStyle(doc, { outlines: { o: { width: 2, color: '#000"/><script>' } } })).toThrow(/hex color or a color token/);
    expect(() => setStyle(doc, { glows: { g: { color: "#fff", blur: -1 } } })).toThrow(/blur/);
    expect(() => setStyle(doc, { outlines: { o: { width: Number.NaN, color: "#000" } } })).toThrow(/width/);
  });

  it("names unknown keys with a suggestion", () => {
    const doc = styled();
    expect(() => setStyle(doc, { colours: { a: "#fff" } } as never)).toThrow(/Unknown key "colours" on style\. Did you mean "colors"\?/);
    expect(() => setStyle(doc, { outlines: { o: { widt: 2, color: "#000" } } } as never)).toThrow(
      /Unknown key "widt" on style\.outlines\.o\. Did you mean "width"\?/,
    );
    expect(() => addNodes(doc, [{ type: "rect", use: { fil: "brand" } } as never])).toThrow(/Unknown key "fil".*"fill"/);
    const { document, nodes } = addNodes(doc, [{ type: "rect" }]);
    expect(() => updateNodes(document, [{ id: nodes[0].id, patch: { use: { glo: "soft" } } }])).toThrow(/Did you mean "glow"/);
    expect(() => updateNodes(document, [{ id: nodes[0].id, patch: { use: "brand" } }])).toThrow(/use must be an object/);
  });

  it("caps the number of tokens", () => {
    const doc = createEmptyDocument("S");
    const colors = Object.fromEntries(Array.from({ length: 257 }, (_, i) => [`c${i}`, "#000000"]));
    expect(() => setStyle(doc, { colors })).toThrow(/at most 256/);
    const raw = { ...doc, style: { colors } };
    expect(() => parseDocument(JSON.parse(JSON.stringify(raw)))).toThrow(/at most 256/);
  });

  it("PUT /document rejects bad tokens and dangling bindings", async () => {
    const dir = await tempDir("ld-style-api-");
    const file = path.join(dir, "api.design.json");
    const good = addNodes(styled(), [{ type: "rect", use: { fill: "brand" } }]).document;
    await saveDocumentFile(file, good);
    const api = await listenApi(dir);
    const put = (document: unknown) =>
      apiFetch(`${api.url}/api/document`, api.token, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: file, document }),
      });
    try {
      const injected = structuredClone(good) as unknown as { style: { colors: Record<string, string> } };
      injected.style.colors.brand = '#fff"/><script>alert(1)</script>';
      expect((await put(injected)).status).toBe(400);
      const dangling = structuredClone(good);
      delete dangling.style!.colors!.brand;
      dangling.style!.glows = {};
      const res = await put(dangling);
      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: string }).error).toMatch(/Missing style tokens: color "brand"/);
      expect(JSON.parse(await readFile(file, "utf8")).style.colors.brand).toBe(BRAND);
    } finally {
      await api.close();
    }
  });
});
