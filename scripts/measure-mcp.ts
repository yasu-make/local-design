/**
 * Measure MCP tools/list sizes: whole payload, per tool, and descriptions.
 * Run: npx tsx scripts/measure-mcp.ts
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const transport = new StdioClientTransport({
  command: "npx",
  args: ["tsx", path.join(root, "src/mcp/index.ts")],
  cwd: root,
  stderr: "pipe",
});
const client = new Client({ name: "local-design-measure", version: "0.0.0" });
await client.connect(transport);
const listed = await client.listTools();
const descriptions = listed.tools.map((tool) => ({
  name: tool.name,
  chars: JSON.stringify(tool).length,
  descriptionChars: (tool.description ?? "").length,
}));
const descriptionTotal = descriptions.reduce((sum, item) => sum + item.descriptionChars, 0);
const addNodes = descriptions.find((item) => item.name === "add_nodes");
const payload = JSON.stringify(listed);
const report = {
  instructionsChars: (client.getInstructions() ?? "").length,
  toolCount: listed.tools.length,
  descriptionTotal,
  addNodesDescriptionChars: addNodes?.descriptionChars ?? 0,
  toolsListJsonChars: payload.length,
  perTool: descriptions,
};
process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
await client.close();
