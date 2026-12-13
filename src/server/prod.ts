import http from "node:http";
import { serveClient } from "./client.js";
import { resolveRealPath } from "../core/paths.js";
import {
  createLocalApp,
  createServerToken,
  resolveWorkspaceRoot,
} from "./app.js";
import { parseServerArgs } from "./args.js";
import { openBrowser } from "./open-browser.js";

const args = parseServerArgs();
const config = {
  token: createServerToken(),
  workspaceRoot: resolveWorkspaceRoot(args.file, args.workspace),
  host: args.host,
  port: args.port,
};
const app = createLocalApp(config);

serveClient(app, config);

http.createServer(app).listen(config.port, config.host, () => {
  const url = `http://${config.host}:${config.port}${args.file ? `/?file=${encodeURIComponent(resolveRealPath(args.file))}` : ""}`;
  process.stderr.write(`Started local-design: ${url}\n`);
  if (args.openBrowser) openBrowser(url);
});
