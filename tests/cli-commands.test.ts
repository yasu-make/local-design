import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULTS } from "../src/constants.js";
import { parseServerArgs } from "../src/server/args.js";
import { readPngSize, runCli, runCliProcess, tempDir, tempFile } from "./helpers.js";

type Placed = { id: string; type: string; x: number; y: number; width: number; height: number };

async function json<T>(args: string[]): Promise<T> {
  return JSON.parse((await runCli(args)).stdout) as T;
}

/** A 512×512 document with rects a (10,10) and b (100,30), and ellipse c (200,50), all 40×40. */
async function threeShapes() {
  const file = await tempFile("cmd.design.json");
  await runCli(["create", file, "--width", "512", "--height", "512"]);
  const [frame] = await json<Array<{ id: string }>>(["list-frames", file]);
  const { ids } = await json<{ ids: Placed[] }>([
    "add-nodes",
    file,
    "--json",
    JSON.stringify([
      { type: "rect", x: 10, y: 10, width: 40, height: 40, fill: "#ff0000" },
      { type: "rect", x: 100, y: 30, width: 40, height: 40, fill: "#00ff00" },
      { type: "ellipse", x: 200, y: 50, width: 40, height: 40, fill: "#0000ff" },
    ]),
  ]);
  const [a, b, c] = ids.map((item) => item.id);
  const node = (id: string) => json<Placed>(["get-node", file, id]);
  return { file, frame: frame.id, a, b, c, node };
}

type Shapes = Awaited<ReturnType<typeof threeShapes>>;

const cases: Array<{ command: string; args: (s: Shapes) => string[]; check: (out: string, s: Shapes) => Promise<void> }> = [
  {
    command: "add-nodes",
    args: (s) => ["add-nodes", s.file, "--json", '[{"type":"rect","x":1,"y":2,"width":3,"height":4}]', "--return", "full"],
    check: async (out, s) => {
      const { nodes } = JSON.parse(out) as { nodes: Placed[] };
      expect(nodes).toMatchObject([{ type: "rect", x: 1, y: 2, width: 3, height: 4 }]);
      expect(await s.node(nodes[0].id)).toMatchObject({ x: 1, y: 2 });
    },
  },
  {
    command: "update-frame",
    args: (s) => ["update-frame", s.file, s.frame, "--width", "300", "--fill", "none", "--adjust", '{"contrast":0.1}'],
    check: async (out) => {
      expect(JSON.parse(out)).toMatchObject({ width: 300, height: 512, fill: null, adjust: { contrast: 0.1 } });
    },
  },
  {
    command: "duplicate",
    args: (s) => ["duplicate", s.file, s.a, "--dx", "5", "--dy", "7"],
    check: async (out, s) => {
      const { ids } = JSON.parse(out) as { ids: Placed[] };
      expect(ids).toHaveLength(1);
      expect(ids[0]).toMatchObject({ type: "rect", x: 15, y: 17 });
      expect(ids[0].id).not.toBe(s.a);
    },
  },
  {
    command: "boolean",
    args: (s) => ["boolean", s.file, "union", s.a, s.b, "--radius", "2"],
    check: async (out, s) => {
      const { ids } = JSON.parse(out) as { ids: Placed[] };
      expect(ids).toMatchObject([{ type: "path", x: 10, y: 10, width: 130, height: 60 }]);
      await expect(s.node(s.a)).rejects.toThrow(/not found/i);
    },
  },
  {
    command: "align",
    args: (s) => ["align", s.file, s.a, s.b, "--to", "top", "--relative-to", "selection"],
    check: async (_out, s) => {
      expect((await s.node(s.b)).y).toBe(10);
      expect((await s.node(s.a)).y).toBe(10);
    },
  },
  {
    command: "distribute",
    args: (s) => ["distribute", s.file, s.a, s.b, s.c, "--axis", "horizontal", "--gap", "10"],
    check: async (_out, s) => {
      expect([(await s.node(s.a)).x, (await s.node(s.b)).x, (await s.node(s.c)).x]).toEqual([10, 60, 110]);
    },
  },
  {
    command: "review",
    args: (s) => ["review", s.file, "--out", path.join(path.dirname(s.file), "review.png"), "--sizes", "64w, 32w"],
    check: async (out) => {
      const summary = JSON.parse(out) as {
        width: number;
        height: number;
        items: Array<{ label: string }>;
        outPath: string;
        png?: unknown;
      };
      expect(summary.items.map((item) => item.label)).toEqual(["64w · 64×64", "32w · 32×32", "32w gray"]);
      expect(summary.png).toBeUndefined();
      expect(readPngSize(await readFile(summary.outPath))).toEqual({ width: summary.width, height: summary.height });
    },
  },
];

describe("CLI commands", () => {
  it.each(cases)("$command", async ({ args, check }) => {
    const shapes = await threeShapes();
    await check((await runCli(args(shapes))).stdout, shapes);
  });

  it("reports a missing argument as an error", async () => {
    await expect(runCli(["duplicate", "x.design.json"])).rejects.toMatchObject({
      stderr: expect.stringContaining("duplicate requires <file> <id...>"),
    });
    await expect(runCli(["distribute", "x.design.json", "a", "--axis", "diagonal"])).rejects.toThrow(/--axis horizontal\|vertical/);
  });
});

describe("CLI process", () => {
  it("prints usage, exits 1 with the message on failure", async () => {
    expect((await runCliProcess(["--help"])).stdout).toContain("Usage: local-design <command>");
    await expect(runCliProcess(["get-node"])).rejects.toMatchObject({
      code: 1,
      stdout: "",
      stderr: "local-design: get-node requires <file> <id>\n",
    });
  });

  it("open creates a missing document and starts the editor on the given host and port", async () => {
    const blocker = net.createServer();
    await new Promise<void>((resolve) => blocker.listen(0, "127.0.0.1", resolve));
    const { port } = blocker.address() as net.AddressInfo;
    const dir = await tempDir();
    const file = path.join(dir, "new.design.json");
    try {
      // The port is taken, so the editor fails to listen and the CLI exits with its code.
      const failure = await runCliProcess(["open", file, "--host", "127.0.0.1", "--port", String(port)], {
        ...process.env,
        XDG_CONFIG_HOME: dir,
      }).catch((error: unknown) => error);
      expect(failure).toMatchObject({ code: 1, stderr: expect.stringContaining(`EADDRINUSE: address already in use 127.0.0.1:${port}`) });
      expect(existsSync(file)).toBe(true);
    } finally {
      await new Promise((resolve) => blocker.close(resolve));
    }
  });
});

describe("parseServerArgs", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("reads flags before environment variables and defaults", () => {
    vi.stubEnv("LOCAL_DESIGN_HOST", "0.0.0.0");
    vi.stubEnv("LOCAL_DESIGN_PORT", "5000");
    vi.stubEnv("LOCAL_DESIGN_WORKSPACE", "/env-ws");
    expect(parseServerArgs(["--port", "4321", "--file", "a.design.json", "--no-open"])).toEqual({
      host: "0.0.0.0",
      port: 4321,
      file: "a.design.json",
      workspace: "/env-ws",
      openBrowser: false,
    });
    vi.stubEnv("LOCAL_DESIGN_HOST", undefined);
    vi.stubEnv("LOCAL_DESIGN_PORT", undefined);
    vi.stubEnv("LOCAL_DESIGN_WORKSPACE", undefined);
    expect(parseServerArgs(["--host", "127.0.0.2", "--workspace", "/ws"])).toEqual({
      host: "127.0.0.2",
      port: DEFAULTS.serverPort,
      file: undefined,
      workspace: "/ws",
      openBrowser: true,
    });
  });
});
