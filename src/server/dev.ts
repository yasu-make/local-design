import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { createServer as createViteServer } from "vite";
import { createApiRouter } from "./app.js";
import { parseServerArgs } from "./args.js";

const args = parseServerArgs();
const app = express();
app.use("/api", createApiRouter());

const httpServer = http.createServer(app);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

const vite = await createViteServer({
  root,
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
  const url = `http://${args.host}:${args.port}${args.file ? `/?file=${encodeURIComponent(path.resolve(args.file))}` : ""}`;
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
