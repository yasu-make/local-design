import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer as createViteServer, type Plugin } from "vite";
import { resolveRealPath } from "../core/paths.js";
import {
  createLocalApp,
  createServerToken,
  injectHtmlToken,
  resolveWorkspaceRoot,
} from "./app.js";
import { parseServerArgs } from "./args.js";

const args = parseServerArgs();
const config = {
  token: createServerToken(),
  workspaceRoot: resolveWorkspaceRoot(args.file, args.workspace),
  host: args.host,
  port: args.port,
};
const app = createLocalApp(config);

const httpServer = http.createServer(app);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

function injectTokenPlugin(token: string): Plugin {
  return {
    name: "local-design-token",
    transformIndexHtml(html) {
      return injectHtmlToken(html, token);
    },
  };
}

const vite = await createViteServer({
  root,
  plugins: [injectTokenPlugin(config.token)],
  server: {
    middlewareMode: true,
    hmr: { server: httpServer },
    host: args.host,
    port: args.port,
    strictPort: true,
  },
  appType: "spa",
});
app.use(vite.middlewares);

httpServer.listen(args.port, args.host, () => {
  const url = `http://${args.host}:${args.port}${args.file ? `/?file=${encodeURIComponent(resolveRealPath(args.file))}` : ""}`;
  process.stderr.write(`Started local-design: ${url}\n`);
  if (args.openBrowser) {
    const start = process.platform === "darwin" ? "open" : process.platform === "win32" ? "start" : "xdg-open";
    import("node:child_process")
      .then(({ spawn }) => {
        spawn(start, [url], { stdio: "ignore", detached: true }).unref();
      })
      .catch(() => undefined);
  }
});
