import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { injectHtmlToken, type LocalServerConfig } from "./app.js";

export function serveClient(app: express.Express, config: LocalServerConfig) {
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
}
