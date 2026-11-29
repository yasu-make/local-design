import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { addFrame, addNodes, createEmptyDocument } from "../src/core/document.js";
import { saveDocumentFile } from "../src/core/io.js";
import { readPngSize, runCli, tempDir } from "./helpers.js";

describe("CLI contact-sheet", () => {
  it("writes one sheet for several files and prints the summary without png", async () => {
    const dir = await tempDir();
    const a = path.join(dir, "a.design.json");
    const b = path.join(dir, "b.design.json");
    let docA = createEmptyDocument({ frame: { name: "One", width: 200, height: 100, fill: "#ffffff" } });
    docA = addFrame(docA, { name: "Two", width: 200, height: 100, fill: "#000000" }).document;
    docA = addNodes(docA, [{ type: "rect", x: 0, y: 0, width: 40, height: 40, fill: "#ff0000" }]).document;
    await saveDocumentFile(a, docA);
    await saveDocumentFile(b, createEmptyDocument({ frame: { name: "Solo", width: 100, height: 100, fill: "#00ff00" } }));
    const out = path.join(dir, "sheet.png");
    const { stdout } = await runCli([
      "contact-sheet",
      a,
      b,
      "--out",
      out,
      "--size",
      "50w",
      "--columns",
      "2",
      "--gray",
    ]);
    const summary = JSON.parse(stdout) as {
      png?: unknown;
      width: number;
      height: number;
      outPath: string;
      items: Array<{ name: string; width: number; height: number; warnings: Array<{ code: string }> }>;
    };
    expect(summary.png).toBeUndefined();
    expect(summary.items.map((item) => item.name)).toEqual(["a.design.json / One", "a.design.json / Two", "b.design.json / Solo"]);
    expect(summary.items[0].warnings.map((warning) => warning.code)).toContain("near_edge");
    expect(summary.items[2]).toMatchObject({ width: 50, height: 50 });
    // 2 columns x 50px; 2 grid rows with gray copies = 4 rows of 50px cells + 22px labels.
    expect(summary.width).toBe(24 * 2 + 2 * 50 + 24);
    expect(summary.height).toBe(24 * 2 + 4 * (50 + 22) + 3 * 24);
    expect(readPngSize(await readFile(out))).toEqual({ width: summary.width, height: summary.height });

    const picked = JSON.parse(
      (await runCli(["contact-sheet", a, "--out", out, "--frames", docA.pages[0].frames[1].id])).stdout,
    ) as { items: Array<{ name: string }> };
    expect(picked.items.map((item) => item.name)).toEqual(["Two"]);
  });

  it("requires files and --out", async () => {
    await expect(runCli(["contact-sheet", "--out", "x.png"])).rejects.toMatchObject({
      stderr: expect.stringContaining("contact-sheet requires"),
    });
  });
});
