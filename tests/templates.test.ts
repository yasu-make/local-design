import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addNodes, createEmptyDocument, firstFrame } from "../src/core/document.js";
import { saveDocumentFile } from "../src/core/io.js";
import { createDocumentFile, exportAllOp, exportPngOp } from "../src/core/ops.js";
import { SAFE_AREA_INSET } from "../src/core/safe-area.js";
import {
  findExportPreset,
  findTemplate,
  presetSize,
  presetSizes,
  showsSafeAreaByDefault,
  templateFrame,
} from "../src/core/templates.js";
import { layoutWarnings } from "../src/core/warnings.js";
import type { DesignDocument } from "../src/core/types.js";
import type { NativeDialogRunner } from "../src/server/export-destination.js";
import { apiFetch, listenApi, MCP, readPngSize, ROOT, runCli, tempDir, tempFile } from "./helpers.js";

async function readDoc(file: string): Promise<DesignDocument> {
  return JSON.parse(await readFile(file, "utf8")) as DesignDocument;
}

async function iconDoc(size: number): Promise<string> {
  const file = await tempFile(`icon-${size}.design.json`);
  const doc = addNodes(createEmptyDocument({ name: "Icon", frame: templateFrame(size === 512 ? "Game icon 512" : "App Store 1024") }), [
    { type: "rect", x: size / 4, y: size / 4, width: size / 2, height: size / 2, fill: "#E03131" },
  ]).document;
  await saveDocumentFile(file, doc);
  return file;
}

describe("document templates", () => {
  it("map to frame size and fill, by label or slug", () => {
    expect(templateFrame("Blank")).toEqual({ width: 800, height: 600, fill: "#ffffff" });
    expect(templateFrame("Game icon 512")).toEqual({ width: 512, height: 512, fill: null });
    expect(templateFrame("game-icon-512")).toEqual({ width: 512, height: 512, fill: null });
    expect(templateFrame("App Store 1024")).toEqual({ width: 1024, height: 1024, fill: "#ffffff" });
    expect(templateFrame("app-store-1024")).toEqual(templateFrame("App Store 1024"));
  });

  it("lets defined frame fields override the template and ignores undefined ones", () => {
    expect(templateFrame("Game icon 512", { width: 256, fill: undefined, name: "Coin" })).toEqual({
      width: 256,
      height: 512,
      fill: null,
      name: "Coin",
    });
  });

  it("rejects unknown names with a suggestion and the list", () => {
    expect(() => findTemplate("Game icon 51")).toThrow(
      'Unknown template "Game icon 51". Did you mean "Game icon 512"? Use one of: Blank, Game icon 512, App Store 1024.',
    );
    expect(() => findTemplate("../../etc/passwd")).toThrow(/^Unknown template "..\/..\/etc\/passwd"\. Use one of:/);
    expect(() => findExportPreset("Roblox 256")).toThrow(/Unknown export preset "Roblox 256"\. Did you mean "Roblox 512"\?/);
  });

  it("createDocumentFile honors template, frame overrides, and rejects frame:false", async () => {
    const file = await tempFile("tpl.design.json");
    const { document: doc } = await createDocumentFile(file, undefined, undefined, "Game icon 512");
    expect(firstFrame(doc)).toMatchObject({ width: 512, height: 512, fill: null });
    expect(firstFrame(await readDoc(file))).toMatchObject({ width: 512, height: 512, fill: null });

    const { document: overridden } = await createDocumentFile(await tempFile("tpl2.design.json"), "X", { fill: "#000000" }, "App Store 1024");
    expect(firstFrame(overridden)).toMatchObject({ width: 1024, height: 1024, fill: "#000000" });

    const { document: plain } = await createDocumentFile(await tempFile("plain.design.json"));
    expect(firstFrame(plain)).toMatchObject({ width: 800, height: 600, fill: "#ffffff" });

    const refused = await tempFile("refused.design.json");
    await expect(createDocumentFile(refused, undefined, false, "Blank")).rejects.toThrow(/frame:false/);
    expect(existsSync(refused)).toBe(false);
  });

  it("shows the safe area by default only on icon template sizes", () => {
    expect(showsSafeAreaByDefault({ width: 512, height: 512 })).toBe(true);
    expect(showsSafeAreaByDefault({ width: 1024, height: 1024 })).toBe(true);
    expect(showsSafeAreaByDefault({ width: 800, height: 600 })).toBe(false);
    expect(showsSafeAreaByDefault({ width: 512, height: 400 })).toBe(false);
  });
});

describe("safe area", () => {
  it("near_edge uses SAFE_AREA_INSET", () => {
    const inset = 512 * SAFE_AREA_INSET;
    const at = (x: number) =>
      layoutWarnings(
        firstFrame(
          addNodes(createEmptyDocument({ frame: { width: 512, height: 512, fill: null } }), [
            { type: "rect", x, y: inset, width: 100, height: 100, fill: "#000000" },
          ]).document,
        ),
      ).filter((warning) => warning.code === "near_edge");
    expect(at(inset)).toEqual([]);
    expect(at(inset - 2)).toHaveLength(1);
    expect(at(inset - 2)[0]).toMatchObject({ dx: 2, dy: 0 });
  });
});

describe("export presets", () => {
  it("resolve sizes, with explicit size winning", () => {
    expect(presetSize("Roblox 512", undefined)).toBe("512w");
    expect(presetSize("app-store-1024", undefined)).toBe("1024w");
    expect(presetSize("Roblox 512", "2x")).toBe("2x");
    expect(presetSize(undefined, undefined)).toBeUndefined();
    expect(() => presetSize("1x, 2x", undefined)).toThrow('Export preset "1x, 2x" has 2 sizes. Use export_all.');
    expect(() => presetSize("nope", "2x")).toThrow(/Unknown export preset "nope"/);
    expect(presetSizes("1x, 2x", undefined)).toEqual(["1x", "2x"]);
    expect(presetSizes("1x-2x", ["64w"])).toEqual(["64w"]);
  });

  it("export exact pixel sizes", async () => {
    const small = await iconDoc(512);
    const robloxOut = path.join(path.dirname(small), "roblox.png");
    const roblox = await exportPngOp(small, robloxOut, { preset: "Roblox 512" });
    expect({ width: roblox.width, height: roblox.height }).toEqual({ width: 512, height: 512 });
    expect(readPngSize(await readFile(robloxOut))).toEqual({ width: 512, height: 512 });

    const big = await iconDoc(1024);
    const storeOut = path.join(path.dirname(big), "store.png");
    await exportPngOp(big, storeOut, { preset: "App Store 1024" });
    expect(readPngSize(await readFile(storeOut))).toEqual({ width: 1024, height: 1024 });

    const upOut = path.join(path.dirname(small), "up.png");
    await exportPngOp(small, upOut, { preset: "App Store 1024" });
    expect(readPngSize(await readFile(upOut))).toEqual({ width: 1024, height: 1024 });

    const all = await exportAllOp(small, { outDir: path.join(path.dirname(small), "all"), preset: "1x, 2x" });
    const sizes = await Promise.all(all.files.map(async (item) => readPngSize(await readFile(item.outPath))));
    expect(sizes).toEqual([
      { width: 512, height: 512 },
      { width: 1024, height: 1024 },
    ]);
  });
});

describe("CLI templates and presets", () => {
  it("create --template and export-png --preset", async () => {
    const file = await tempFile("cli-tpl.design.json");
    const created = JSON.parse((await runCli(["create", file, "--template", "Game icon 512"])).stdout) as {
      frames: Array<{ width: number; height: number; fill: string | null }>;
    };
    expect(created.frames).toEqual([expect.objectContaining({ width: 512, height: 512, fill: null })]);

    const slug = await tempFile("cli-slug.design.json");
    await runCli(["create", slug, "--template=app-store-1024", "--fill", "#112233"]);
    expect(firstFrame(await readDoc(slug))).toMatchObject({ width: 1024, height: 1024, fill: "#112233" });

    const out = path.join(path.dirname(file), "cli-roblox.png");
    await runCli(["export-png", file, "--out", out, "--preset", "Roblox 512"]);
    expect(readPngSize(await readFile(out))).toEqual({ width: 512, height: 512 });

    const outDir = path.join(path.dirname(file), "cli-all");
    const batch = JSON.parse((await runCli(["export-all", file, "--out-dir", outDir, "--preset", "App Store 1024"])).stdout) as {
      files: Array<{ outPath: string }>;
    };
    expect(batch.files).toHaveLength(1);
    expect(readPngSize(await readFile(batch.files[0].outPath))).toEqual({ width: 1024, height: 1024 });
  });

  it("errors on an unknown template, unknown preset, or template with --no-frame", async () => {
    const file = await tempFile("cli-bad.design.json");
    await expect(runCli(["create", file, "--template", "Huge"])).rejects.toMatchObject({
      stderr: expect.stringContaining('Unknown template "Huge"'),
    });
    await expect(runCli(["create", file, "--template", "Blank", "--no-frame"])).rejects.toMatchObject({
      stderr: expect.stringContaining("frame:false"),
    });
    expect(existsSync(file)).toBe(false);
    await runCli(["create", file]);
    await expect(
      runCli(["export-png", file, "--out", path.join(path.dirname(file), "x.png"), "--preset", "Tiny"]),
    ).rejects.toMatchObject({ stderr: expect.stringContaining('Unknown export preset "Tiny"') });
  });
});

describe("MCP templates and presets", () => {
  let client: Client;

  beforeAll(async () => {
    const transport = new StdioClientTransport({ command: "npx", args: ["tsx", MCP], cwd: ROOT, stderr: "pipe" });
    client = new Client({ name: "local-design-templates-test", version: "0.0.0" });
    await client.connect(transport);
  });

  afterAll(async () => {
    await client.close();
  });

  type ToolResult = { isError?: boolean; content: Array<{ type: string; text: string }> };
  const call = async (name: string, args: Record<string, unknown>) =>
    (await client.callTool({ name, arguments: args })) as ToolResult;

  it("create_document with a template and export_png with a preset", async () => {
    const file = await tempFile("mcp-tpl.design.json");
    const created = await call("create_document", { path: file, template: "App Store 1024" });
    expect(created.isError).toBeFalsy();
    expect(JSON.parse(created.content[0].text).frames).toEqual([
      expect.objectContaining({ width: 1024, height: 1024, fill: "#ffffff" }),
    ]);

    const out = path.join(path.dirname(file), "mcp-store.png");
    const exported = await call("export_png", { path: file, outPath: out, preset: "App Store 1024" });
    expect(exported.isError).toBeFalsy();
    expect(readPngSize(await readFile(out))).toEqual({ width: 1024, height: 1024 });

    const resized = path.join(path.dirname(file), "mcp-resized.png");
    await call("export_png", { path: file, outPath: resized, preset: "Roblox 512", size: "64w" });
    expect(readPngSize(await readFile(resized))).toEqual({ width: 64, height: 64 });
  });

  it("rejects unknown templates and presets clearly", async () => {
    const file = await tempFile("mcp-bad.design.json");
    const bad = await call("create_document", { path: file, template: "Poster" });
    expect(bad.isError).toBe(true);
    expect(bad.content[0].text).toContain('Unknown template "Poster". Use one of: Blank, Game icon 512, App Store 1024.');
    expect(existsSync(file)).toBe(false);

    const withFalse = await call("create_document", { path: file, template: "Blank", frame: false });
    expect(withFalse.isError).toBe(true);

    await call("create_document", { path: file });
    const badPreset = await call("export_all", { path: file, outDir: path.dirname(file), preset: "Roblox 5122" });
    expect(badPreset.isError).toBe(true);
    expect(badPreset.content[0].text).toContain('Did you mean "Roblox 512"?');
  });
});

describe("POST /api/document/new with a template", () => {
  it("creates the chosen template and rejects unknown ones before the dialog", async () => {
    const workspace = await tempDir("ld-tpl-ws-");
    const created = path.join(workspace, "icon.design.json");
    let dialogs = 0;
    const dialogRunner: NativeDialogRunner = async () => {
      dialogs += 1;
      return { status: "ok", path: created, existed: false };
    };
    const api = await listenApi(workspace, { dialogRunner });
    const post = (body: unknown) =>
      apiFetch(`${api.url}/api/document/new`, api.token, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    try {
      const unknown = await post({ template: "Huge" });
      expect(unknown.status).toBe(400);
      expect(((await unknown.json()) as { error: string }).error).toContain('Unknown template "Huge"');
      const wrongType = await post({ template: 512 });
      expect(wrongType.status).toBe(400);
      expect(dialogs).toBe(0);

      const ok = await post({ template: "game-icon-512" });
      expect(ok.status).toBe(200);
      const body = (await ok.json()) as { document: DesignDocument };
      expect(firstFrame(body.document)).toMatchObject({ width: 512, height: 512, fill: null });
      expect(firstFrame(await readDoc(created))).toMatchObject({ width: 512, height: 512, fill: null });
      expect(dialogs).toBe(1);
    } finally {
      await api.close();
    }
  });
});
