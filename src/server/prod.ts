import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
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

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const clientDir = path.join(root, "dist/client");
app.use(express.static(clientDir, { index: false }));
app.use((req, res, next) => {
  if (req.method !== "GET" || req.path.startsWith("/api")) {
    next();
    return;
  }
  const index = path.join(clientDir, "index.html");
  if (!fs.existsSync(index)) {
    res.status(500).send("Client build missing. Run npm run build.");
    return;
  }
  const html = fs.readFileSync(index, "utf8");
  res.type("html").send(injectHtmlToken(html, config.token));
});

http.createServer(app).listen(config.port, config.host, () => {
  const url = `http://${config.host}:${config.port}${args.file ? `/?file=${encodeURIComponent(resolveRealPath(args.file))}` : ""}`;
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
