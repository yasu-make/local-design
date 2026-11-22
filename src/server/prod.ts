import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { createApiRouter } from "./app.js";
import { parseServerArgs } from "./args.js";

const args = parseServerArgs();
const app = express();
app.use("/api", createApiRouter());

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const clientDir = path.join(root, "dist/client");
app.use(express.static(clientDir));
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
  res.sendFile(index);
});

http.createServer(app).listen(args.port, args.host, () => {
  const url = `http://${args.host}:${args.port}${args.file ? `/?file=${encodeURIComponent(path.resolve(args.file))}` : ""}`;
  process.stderr.write(`Started local-design: ${url}\n`);
});
