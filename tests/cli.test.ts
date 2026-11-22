import { readFile } from "node:fs/promises";
import path from "node:path";
import { XMLParser } from "fast-xml-parser";
import { describe, expect, it } from "vitest";
import { readPngSize, runCli, tempFile } from "./helpers.js";

describe("CLI", () => {
  it("creates a document, adds shapes and text, and exports PNG/SVG", async () => {
    const file = await tempFile("cli.design.json");
    await runCli(["create", file, "--name", "CLI文書"]);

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
    const r1 = JSON.parse((await runCli(["export-png", file, "--out", png1, "--scale", "1"])).stdout) as {
      width: number;
      height: number;
    };
    const r2 = JSON.parse((await runCli(["export-png", file, "--out", png2, "--scale", "2"])).stdout) as {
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
});
