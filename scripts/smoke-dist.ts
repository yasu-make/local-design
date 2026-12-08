/**
 * Smoke test for the built package: runs dist/cli and dist/mcp with plain node.
 * Run after npm run build: npx tsx scripts/smoke-dist.ts
 */
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { PNG } from "pngjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const cliPath = path.join(root, "dist/cli/index.js");
const run = promisify(execFile);

function check(ok: boolean, message: string): void {
  if (!ok) throw new Error(message);
  process.stdout.write(`ok - ${message}\n`);
}

async function cli(...args: string[]): Promise<string> {
  return (await run(process.execPath, [cliPath, ...args], { encoding: "utf8" })).stdout;
}

const dir = await mkdtemp(path.join(os.tmpdir(), "ld-smoke-"));
try {
  check((await cli("--help")).includes("Usage: local-design"), "dist/cli prints usage");

  const file = path.join(dir, "smoke.design.json");
  await cli("create", file, "--width", "64", "--height", "32");
  // Text makes the export load the bundled fonts relative to dist.
  await cli("add-node", file, "--type", "text", "--x", "4", "--y", "4", "--content", "Hi", "--fill", "#111111");
  const out = path.join(dir, "smoke.png");
  await cli("export-png", file, "--out", out, "--size", "2x");
  const png = PNG.sync.read(await readFile(out));
  check(png.width === 128 && png.height === 64, "dist/cli exports a PNG with text");

  const client = new Client({ name: "smoke-dist", version: "0.0.0" });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(root, "dist/mcp/index.js")] }));
  try {
    const { tools } = await client.listTools();
    check(tools.some((tool) => tool.name === "create_design"), `dist/mcp lists ${tools.length} tools`);
    const result = await client.callTool({ name: "list_frames", arguments: { path: file } });
    const [content] = result.content as Array<{ type: string; text: string }>;
    const frames = JSON.parse(content.text) as Array<{ width: number }>;
    check(!result.isError && frames[0]?.width === 64, "dist/mcp runs list_frames");
  } finally {
    await client.close();
  }
} finally {
  await rm(dir, { recursive: true, force: true });
}
