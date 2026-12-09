import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DocumentExistsError, resolveNewDocumentPath } from "../src/core/io.js";
import { resolveRealPath } from "../src/core/paths.js";
import { MCP, ROOT, runCli, tempDir } from "./helpers.js";

/** Typed path → file name that gets written. */
const CASES: Array<[string, string]> = [
  ["foo", "foo.design.json"],
  ["foo.json", "foo.design.json"],
  ["foo.design", "foo.design.json"],
  ["foo.design.json", "foo.design.json"],
  ["Foo.DESIGN.JSON", "Foo.design.json"],
  ["Foo.Json", "Foo.design.json"],
  [path.join("nested", "deeper", "bar"), path.join("nested", "deeper", "bar.design.json")],
];

/** Every file under `dir`, relative to it. */
async function filesIn(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => path.relative(dir, path.join(entry.parentPath, entry.name)))
    .sort();
}

type Create = (typed: string) => Promise<{ error?: string; path?: string }>;

/** The same expectations for every route that creates a document. */
function describeCreateRoute(name: string, create: () => Create) {
  describe(name, () => {
    for (const [typed, written] of CASES) {
      it(`${typed} → ${written}`, async () => {
        const dir = await tempDir("ld-ext-");
        const result = await create()(path.join(dir, typed));
        expect(result.error).toBeUndefined();
        expect(result.path).toBe(resolveRealPath(path.join(dir, written)));
        expect(await filesIn(dir)).toEqual([written]);
      });
    }

    it("does not replace a file it was not given by name", async () => {
      const dir = await tempDir("ld-ext-taken-");
      const taken = path.join(dir, "taken.design.json");
      await writeFile(taken, "keep");
      const result = await create()(path.join(dir, "taken"));
      expect(result.error).toContain(`File already exists: ${taken}`);
      expect(await readFile(taken, "utf8")).toBe("keep");
      expect(await filesIn(dir)).toEqual(["taken.design.json"]);
    });

    it("replaces a file named with the full extension, as before", async () => {
      const dir = await tempDir("ld-ext-named-");
      const named = path.join(dir, "named.design.json");
      await writeFile(named, "old");
      const result = await create()(named);
      expect(result.path).toBe(resolveRealPath(named));
      expect(JSON.parse(await readFile(named, "utf8"))).toMatchObject({ name: "named" });
    });
  });
}

describe("resolveNewDocumentPath", () => {
  it("adds .design.json and keeps the folder", () => {
    for (const [typed, written] of CASES) {
      expect(resolveNewDocumentPath(path.join("/tmp/ld-x", typed))).toBe(resolveRealPath(path.join("/tmp/ld-x", written)));
    }
  });

  it("throws DocumentExistsError only when the changed name is taken", async () => {
    const dir = await tempDir("ld-ext-core-");
    await writeFile(path.join(dir, "a.design.json"), "{}");
    expect(() => resolveNewDocumentPath(path.join(dir, "a"))).toThrow(DocumentExistsError);
    expect(resolveNewDocumentPath(path.join(dir, "a.design.json"))).toBe(resolveRealPath(path.join(dir, "a.design.json")));
  });

  it("refuses a folder instead of writing beside it", async () => {
    const dir = await tempDir("ld-ext-folder-");
    await mkdir(path.join(dir, "icons"));
    expect(() => resolveNewDocumentPath(path.join(dir, "icons"))).toThrow("Path is a folder, not a file");
    expect(() => resolveNewDocumentPath(path.join(dir, "icons", "."))).toThrow("Path is a folder, not a file");
    expect(await filesIn(dir)).toEqual([]);
  });
});

describe("document extension over MCP and CLI", () => {
  let client: Client;

  beforeAll(async () => {
    client = new Client({ name: "local-design-ext-test", version: "0.0.0" });
    await client.connect(new StdioClientTransport({ command: "npx", args: ["tsx", MCP], cwd: ROOT, stderr: "pipe" }));
  });

  afterAll(async () => {
    await client.close();
  });

  async function call(name: string, args: Record<string, unknown>): Promise<{ error?: string; body?: Record<string, unknown> }> {
    const result = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: Array<{ type: string; text?: string }> };
    const text = result.content.find((item) => item.type === "text")?.text ?? "";
    if (result.isError) {
      // create_design reports a failed op inside its JSON; other tools return the message.
      const parsed = text.startsWith("{") ? (JSON.parse(text) as { error?: { message: string } }) : undefined;
      return { error: parsed?.error?.message ?? text };
    }
    return { body: JSON.parse(text) as Record<string, unknown> };
  }

  describeCreateRoute("MCP create_document", () => async (typed) => {
    const { error, body } = await call("create_document", { path: typed });
    return { error, path: body?.path as string | undefined };
  });

  describeCreateRoute("MCP create_design", () => async (typed) => {
    const { error, body } = await call("create_design", {
      path: typed,
      ops: [{ op: "create_document", frame: { width: 16, height: 16 } }, { op: "add_nodes", nodes: [{ type: "rect", width: 4, height: 4 }] }],
    });
    return { error, path: body?.path as string | undefined };
  });

  describeCreateRoute("CLI create", () => async (typed) => {
    try {
      const { stdout } = await runCli(["create", typed]);
      return { path: (JSON.parse(stdout) as { path: string }).path };
    } catch (error) {
      return { error: (error as Error).message };
    }
  });

  it("opening, editing, and exporting keep the path as given", async () => {
    const dir = await tempDir("ld-ext-keep-");
    const bare = path.join(dir, "bare");
    const notFound = `File not found: ${resolveRealPath(bare)}`;
    expect((await call("open_document", { path: bare })).error).toContain(notFound);
    expect((await call("add_nodes", { path: bare, nodes: [{ type: "rect" }] })).error).toContain(notFound);
    expect((await call("create_design", { path: bare, ops: [{ op: "add_frame" }] })).error).toContain(notFound);
    await expect(runCli(["list-frames", bare])).rejects.toThrow(notFound);

    const doc = path.join(dir, "doc.design.json");
    const png = path.join(dir, "out", "icon");
    const created = await call("create_design", {
      path: doc,
      ops: [{ op: "create_document", frame: { width: 8, height: 8 } }, { op: "export_png", outPath: png }],
    });
    expect(created.body?.path).toBe(resolveRealPath(doc));
    expect(existsSync(png)).toBe(true);
    expect(await filesIn(dir)).toEqual(["doc.design.json", path.join("out", "icon")]);
  });
});
