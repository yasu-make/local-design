import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { XMLParser } from "fast-xml-parser";
import { describe, expect, it } from "vitest";
import { pngDataUrl, pngPixel, readPngSize, runCli, stripePng, tempFile, TINY_RED_PNG } from "./helpers.js";

describe("CLI", () => {
  it("creates a document, adds shapes and text, and exports PNG/SVG", async () => {
    const file = await tempFile("cli.design.json");
    await runCli(["create", file, "--name", "CLI document"]);

    const framesRaw = await runCli(["list-frames", file]);
    const frames = JSON.parse(framesRaw.stdout) as Array<{ id: string; width: number; height: number }>;
    expect(frames.length).toBeGreaterThan(0);
    const frame = frames[0];

    await runCli(["add-node", file, "--type", "rect", "--x", "10", "--y", "10", "--width", "40", "--height", "20", "--fill", "#ff0000"]);
    await runCli(["add-node", file, "--type", "ellipse", "--x", "60", "--y", "10", "--width", "30", "--height", "30", "--fill", "#0000ff"]);
    await runCli(["add-node", file, "--type", "path", "--x", "10", "--y", "50", "--width", "40", "--height", "20", "--d", "M 0 0 L 40 20", "--stroke", "#00aa00"]);
    await runCli(["add-node", file, "--type", "text", "--x", "10", "--y", "80", "--content", "Hello", "--fill", "#222222"]);

    const nodesRaw = await runCli(["list-nodes", file, "--frame", frame.id]);
    const nodes = JSON.parse(nodesRaw.stdout) as Array<{ id: string; type: string }>;
    expect(nodes.map((node) => node.type).sort()).toEqual(["ellipse", "path", "rect", "text"]);

    const rect = nodes.find((node) => node.type === "rect");
    if (!rect) throw new Error("rect missing");
    await runCli(["update-node", rect.id ? file : file, rect.id, "--fill", "#00ff00"]);
    const got = JSON.parse((await runCli(["get-node", file, rect.id])).stdout) as { fill: string };
    expect(got.fill).toBe("#00ff00");

    const png1 = path.join(path.dirname(file), "out-1.png");
    const png2 = path.join(path.dirname(file), "out-2.png");
    const svgPath = path.join(path.dirname(file), "out.svg");
    const r1 = JSON.parse((await runCli(["export-png", file, "--out", png1, "--size", "1x"])).stdout) as {
      width: number;
      height: number;
    };
    const r2 = JSON.parse((await runCli(["export-png", file, "--out", png2, "--size", "2x"])).stdout) as {
      width: number;
      height: number;
    };
    await runCli(["export-svg", file, "--out", svgPath]);

    const png1buf = await readFile(png1);
    const png2buf = await readFile(png2);
    expect(readPngSize(png1buf)).toEqual({ width: frame.width, height: frame.height });
    expect(readPngSize(png2buf)).toEqual({ width: frame.width * 2, height: frame.height * 2 });
    expect(r1.width).toBe(frame.width);
    expect(r2.width).toBe(frame.width * 2);

    const svg = await readFile(svgPath, "utf8");
    const parsed = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@_" }).parse(svg);
    expect(parsed.svg).toBeTruthy();
    expect(parsed.svg.rect ?? parsed.svg.g).toBeTruthy();
    expect(svg).toContain("<ellipse");
    expect(svg).toContain("<path");
    expect(svg).toContain("<text");
    expect(svg).toContain("Hello");

    await runCli(["delete-node", file, rect.id]);
    const after = JSON.parse((await runCli(["list-nodes", file])).stdout) as Array<{ id: string }>;
    expect(after.some((node) => node.id === rect.id)).toBe(false);
  });

  it("groups and ungroups via CLI, and adds line/image plus transparent and selection export", async () => {
    const file = await tempFile("cli-more.design.json");
    await runCli(["create", file, "--name", "CLI extra"]);
    const frames = JSON.parse((await runCli(["list-frames", file])).stdout) as Array<{ id: string }>;

    await runCli([
      "add-node",
      file,
      "--type",
      "line",
      "--x",
      "10",
      "--y",
      "10",
      "--width",
      "40",
      "--height",
      "20",
      "--x1",
      "40",
      "--y1",
      "0",
      "--x2",
      "0",
      "--y2",
      "20",
      "--stroke",
      "#111111",
    ]);
    await runCli([
      "add-node",
      file,
      "--type",
      "image",
      "--json",
      JSON.stringify({ type: "image", x: 60, y: 10, width: 16, height: 16, src: TINY_RED_PNG }),
    ]);
    await runCli(["add-node", file, "--type", "rect", "--x", "90", "--y", "10", "--width", "20", "--height", "20", "--fill", "#ff0000"]);
    await runCli(["add-node", file, "--type", "rect", "--x", "120", "--y", "10", "--width", "20", "--height", "20", "--fill", "#0000ff"]);

    const nodes = JSON.parse((await runCli(["list-nodes", file])).stdout) as Array<{ id: string; type: string }>;
    expect(nodes.map((node) => node.type).sort()).toEqual(["image", "line", "rect", "rect"]);
    const line = JSON.parse((await runCli(["get-node", file, nodes.find((node) => node.type === "line")!.id])).stdout) as {
      width: number;
      height: number;
      x1: number;
      x2: number;
    };
    expect(line.width).toBeGreaterThan(0);
    expect(line.height).toBeGreaterThan(0);
    expect(line.x1).not.toBe(line.x2);

    const rects = nodes.filter((node) => node.type === "rect");
    const grouped = JSON.parse((await runCli(["group", file, rects[0].id, rects[1].id])).stdout) as {
      ids: Array<{ id: string }>;
    };
    expect(grouped.ids[0].id).toBeTruthy();
    await runCli(["ungroup", file, grouped.ids[0].id]);
    const afterUngroup = JSON.parse((await runCli(["list-nodes", file])).stdout) as Array<{ type: string }>;
    expect(afterUngroup.filter((node) => node.type === "rect")).toHaveLength(2);

    const addedFrame = JSON.parse((await runCli(["add-frame", file, "--name", "Frame 2"])).stdout) as { id: string; name: string };
    expect(addedFrame.name).toBe("Frame 2");
    const allFrames = JSON.parse((await runCli(["list-frames", file])).stdout) as Array<{ id: string }>;
    expect(allFrames).toHaveLength(2);

    const transparentPng = path.join(path.dirname(file), "cli-transparent.png");
    await runCli(["export-png", file, "--out", transparentPng, "--transparent"]);
    expect(pngPixel(await readFile(transparentPng), 0, 0).a).toBe(0);

    const selectionSvg = path.join(path.dirname(file), "cli-selection.svg");
    const lineId = nodes.find((node) => node.type === "line")!.id;
    await runCli(["export-svg", file, "--out", selectionSvg, "--ids", lineId, "--frame", frames[0].id, "--transparent"]);
    const svg = await readFile(selectionSvg, "utf8");
    expect(svg).toContain("<line");
    expect(svg).not.toContain("<image");
    expect(svg).not.toMatch(/data-frame-bg/);
  });

  it("creates a sized transparent frame and batch-exports", async () => {
    const file = await tempFile("cli-icon.design.json");
    const created = JSON.parse(
      (await runCli(["create", file, "--name", "Icon", "--width", "512", "--height", "512", "--fill", "none"])).stdout,
    ) as { frames: Array<{ width: number; height: number; fill: string | null }> };
    expect(created.frames[0].width).toBe(512);
    expect(created.frames[0].height).toBe(512);
    expect(created.frames[0].fill).toBeNull();
    await runCli(["add-node", file, "--type", "ellipse", "--x", "80", "--y", "80", "--width", "352", "--height", "352", "--fill", "#3b82f6"]);
    const outDir = path.join(path.dirname(file), "batch");
    const batch = JSON.parse(
      (await runCli(["export-all", file, "--out-dir", outDir, "--formats", "png, svg", "--sizes", "1x, 2x,", "--transparent"])).stdout,
    ) as { files: Array<{ outPath: string }> };
    expect(batch.files).toHaveLength(3);
  });

  it("vectorizes an image node via CLI", async () => {
    const file = await tempFile("cli-vectorize.design.json");
    await runCli(["create", file, "--name", "V", "--width", "16", "--height", "16", "--fill", "none"]);
    await runCli([
      "add-node",
      file,
      "--type",
      "image",
      "--src",
      TINY_RED_PNG,
      "--x",
      "0",
      "--y",
      "0",
      "--width",
      "8",
      "--height",
      "8",
    ]);
    const nodes = JSON.parse((await runCli(["list-nodes", file])).stdout) as Array<{ id: string; type: string }>;
    const image = nodes.find((node) => node.type === "image");
    if (!image) throw new Error("image missing");
    const result = JSON.parse(
      (await runCli(["vectorize", file, "--node", image.id, "--colors", "2", "--detail", "8"])).stdout,
    ) as { ids: Array<{ id: string }> };
    expect(result.ids[0].id).toMatch(/^group_/);
    const after = JSON.parse((await runCli(["get-node", file, result.ids[0].id])).stdout) as {
      type: string;
      name: string;
      children: Array<{ type: string }>;
    };
    expect(after.type).toBe("group");
    expect(after.name).toMatch(/\(vector\)/);
    expect(after.children.length).toBeGreaterThanOrEqual(1);
    expect(after.children.every((child) => child.type === "path")).toBe(true);
  });

  it("honors --colors by changing the palette size", async () => {
    const src = pngDataUrl(stripePng(8));
    const file = await tempFile("cli-colors.design.json");
    await runCli(["create", file, "--name", "Stripes", "--width", "64", "--height", "16", "--fill", "none"]);
    await runCli(["add-node", file, "--type", "image", "--src", src, "--width", "64", "--height", "16"]);
    const nodes = JSON.parse((await runCli(["list-nodes", file])).stdout) as Array<{ id: string; type: string }>;
    const image = nodes.find((node) => node.type === "image");
    if (!image) throw new Error("image missing");

    const few = JSON.parse(
      (await runCli(["vectorize", file, "--node", image.id, "--colors", "3", "--detail", "8", "--return", "full"])).stdout,
    ) as { nodes: Array<{ type: string; children: Array<{ fill: string }> }> };
    expect(few.nodes[0]?.type).toBe("group");
    const fewPalette = new Set(few.nodes[0].children.map((child) => child.fill));
    expect(fewPalette.size).toBe(3);
    // Stacked VTracer may emit more than one path per fill; Colors caps unique fills.
    expect(few.nodes[0].children.length).toBeGreaterThanOrEqual(fewPalette.size);

    const fileMany = await tempFile("cli-colors-many.design.json");
    await runCli(["create", fileMany, "--name", "Stripes", "--width", "64", "--height", "16", "--fill", "none"]);
    await runCli(["add-node", fileMany, "--type", "image", "--src", src, "--width", "64", "--height", "16"]);
    const nodesMany = JSON.parse((await runCli(["list-nodes", fileMany])).stdout) as Array<{ id: string; type: string }>;
    const imageMany = nodesMany.find((node) => node.type === "image");
    if (!imageMany) throw new Error("image missing");
    const many = JSON.parse(
      (
        await runCli(["vectorize", fileMany, "--node", imageMany.id, "--colors=8", "--detail=8", "--return", "full"])
      ).stdout,
    ) as { nodes: Array<{ type: string; children: Array<{ fill: string }> }> };
    const manyPalette = new Set(many.nodes[0].children.map((child) => child.fill));
    expect(manyPalette.size).toBeGreaterThan(fewPalette.size);
    expect(manyPalette.size).toBe(8);
  });

  it("reorders nodes via CLI", async () => {
    const file = await tempFile("cli-reorder.design.json");
    await runCli(["create", file, "--name", "Z", "--width", "40", "--height", "40", "--fill", "none"]);
    await runCli(["add-node", file, "--type", "rect", "--name", "a", "--x", "0", "--y", "0", "--width", "8", "--height", "8", "--fill", "#ff0000"]);
    await runCli(["add-node", file, "--type", "rect", "--name", "b", "--x", "8", "--y", "0", "--width", "8", "--height", "8", "--fill", "#00ff00"]);
    const before = JSON.parse((await runCli(["list-nodes", file])).stdout) as Array<{ id: string; name: string }>;
    await runCli(["reorder", file, before[0].id, "--to", "front"]);
    const after = JSON.parse((await runCli(["list-nodes", file])).stdout) as Array<{ name: string }>;
    expect(after.map((node) => node.name)).toEqual(["b", "a"]);
  });

  it("sets and shows style tokens, binds with update-node --use, and checks a set", async () => {
    const file = await tempFile("cli-style.design.json");
    await runCli(["create", file, "--name", "S", "--width", "64", "--height", "64", "--fill", "#ffffff"]);
    const set = JSON.parse(
      (
        await runCli([
          "style", "set", file,
          "--color", "brand=#ff0000",
          "--color", "ink=#111111",
          "--outline", "line=4:ink",
          "--glow", "soft=#ffcc00:8:2:0.5",
        ])
      ).stdout,
    ) as { style: { colors: Record<string, string>; outlines: Record<string, unknown>; glows: Record<string, unknown> } };
    expect(set.style.colors).toEqual({ brand: "#ff0000", ink: "#111111" });
    expect(set.style.outlines).toEqual({ line: { width: 4, color: "ink" } });
    expect(set.style.glows).toEqual({ soft: { color: "#ffcc00", blur: 8, spread: 2, opacity: 0.5 } });

    const added = JSON.parse(
      (await runCli(["add-node", file, "--type", "rect", "--x", "12", "--y", "12", "--width", "40", "--height", "40", "--fill", "#999999"])).stdout,
    ) as { ids: Array<{ id: string }> };
    const id = added.ids[0].id;
    await runCli(["update-node", file, id, "--use", '{"fill":"brand","glow":"soft"}']);
    await runCli(["style", "set", file, "--color", "brand=#00ff00"]);
    const got = JSON.parse((await runCli(["get-node", file, id])).stdout) as { fill: string; effects: Array<{ color: string }> };
    expect(got.fill).toBe("#00ff00");
    expect(got.effects[0].color).toBe("#ffcc00");

    const shown = JSON.parse((await runCli(["style", "show", file])).stdout) as {
      colors: Record<string, { value: string; nodes: string[] }>;
    };
    expect(shown.colors.brand).toEqual({ value: "#00ff00", nodes: [id] });

    await expect(runCli(["style", "set", file, "--delete", "brand"])).rejects.toThrow(/color "brand" is used by/);
    await expect(runCli(["style", "set", file, "--delete", "nope"])).rejects.toThrow(/No style token named "nope"/);
    await expect(runCli(["style", "set", file, "--color", "Bad=#fff"])).rejects.toThrow(/token name "Bad"/);
    await expect(runCli(["style", "set", file, "--color", "__proto__=#fff"])).rejects.toThrow(/token name "__proto__"/);
    await expect(runCli(["style", "set", file, "--outline", "__proto__=2:#000"])).rejects.toThrow(/token name "__proto__"/);
    await expect(runCli(["style", "set", file, "--color", "constructor=#fff"])).rejects.toThrow(/reserved/);
    await expect(runCli(["style", "set", file, "--color", 'x=#fff" onload="1'])).rejects.toThrow(/#RGB/);
    await expect(runCli(["style", "set", file, "--outline", "x=wide:ink"])).rejects.toThrow(/width must be a number/);

    const text = (await runCli(["check-set", file, "--palette", "#123456"])).stdout;
    expect(text).toMatch(/1 file\(s\), 1 frame\(s\), palette 3 color\(s\), 0 outlier\(s\)/);
    expect(text).toMatch(/note: Need at least 2 frames/);
    await runCli(["add-frame", file, "--width", "64", "--height", "64"]);
    const json = (await runCli(["check-set", file, "--json"])).stdout;
    expect(json.trim()).not.toContain("\n");
    expect(JSON.parse(json)).toMatchObject({ summary: { files: 1, frames: 2 } });

    const notes = path.join(path.dirname(file), "notes.json");
    await writeFile(notes, "{}");
    await expect(runCli(["check-set", notes])).rejects.toThrow(/\.design\.json documents only/);
    await expect(runCli(["check-set"])).rejects.toThrow(/check-set requires/);
  });
});

