import { existsSync } from "node:fs";
import { mkdir, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { API_TOKEN_HEADER } from "../src/constants.js";
import { createEmptyDocument } from "../src/core/document.js";
import { exportAllFrames } from "../src/core/export-batch.js";
import {
  AssetPathError,
  embedImageSrc,
  fileToDataUrl,
  resolveDocumentAssetPath,
  resolveExportAssetPath,
} from "../src/core/images.js";
import { saveDocumentFile } from "../src/core/io.js";
import { exportAllOp, exportPngOp } from "../src/core/ops.js";
import { apiFetch, listenApi, rawRequest, runCli, tempDir, TINY_RED_PNG_BYTES } from "./helpers.js";

async function writeDoc(dir: string, name = "icon.design.json") {
  const file = path.join(dir, name);
  await saveDocumentFile(file, createEmptyDocument({ name: "Icon", frame: { width: 16, height: 16, fill: "#ffffff" } }));
  return file;
}

describe("local API host, origin, and token", () => {
  it("rejects Host: evil.example with 403", async () => {
    const dir = await tempDir("ld-sec-host-");
    const api = await listenApi(dir);
    try {
      const res = await rawRequest({
        port: api.port,
        path: "/api/health",
        headers: { Host: "evil.example", [API_TOKEN_HEADER]: api.token },
      });
      expect(res.status).toBe(403);
    } finally {
      await api.close();
    }
  });

  it("rejects Origin: http://evil.example with 403", async () => {
    const dir = await tempDir("ld-sec-origin-");
    const api = await listenApi(dir);
    try {
      const res = await apiFetch(`${api.url}/api/health`, api.token, {
        headers: { Origin: "http://evil.example" },
      });
      expect(res.status).toBe(403);
    } finally {
      await api.close();
    }
  });

  it("rejects a missing token with 401", async () => {
    const dir = await tempDir("ld-sec-token-");
    const api = await listenApi(dir);
    try {
      const res = await apiFetch(`${api.url}/api/health`, null);
      expect(res.status).toBe(401);
    } finally {
      await api.close();
    }
  });

  it("allows same-origin Host with a valid token", async () => {
    const dir = await tempDir("ld-sec-ok-");
    const api = await listenApi(dir);
    try {
      const res = await apiFetch(`${api.url}/api/health`, api.token);
      expect(res.status).toBe(200);
      await expect(res.json()).resolves.toMatchObject({ ok: true, name: "local-design" });
    } finally {
      await api.close();
    }
  });
});

describe("response headers", () => {
  it("forbids framing and referrers on every response, including errors", async () => {
    const dir = await tempDir("ld-sec-headers-");
    const api = await listenApi(dir);
    try {
      for (const token of [api.token, null]) {
        const res = await apiFetch(`${api.url}/api/health`, token);
        expect(res.headers.get("x-frame-options")).toBe("DENY");
        expect(res.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
        expect(res.headers.get("referrer-policy")).toBe("no-referrer");
        expect(res.headers.get("x-content-type-options")).toBe("nosniff");
      }
    } finally {
      await api.close();
    }
  });

  it("serves SVG assets sandboxed so they cannot run script as a page", async () => {
    const dir = await tempDir("ld-sec-svg-asset-");
    const file = await writeDoc(dir);
    await writeFile(
      path.join(dir, "evil.svg"),
      `<svg xmlns="http://www.w3.org/2000/svg"><script>fetch("/")</script></svg>`,
    );
    const api = await listenApi(dir);
    try {
      const res = await apiFetch(
        `${api.url}/api/asset?file=${encodeURIComponent(file)}&src=${encodeURIComponent("evil.svg")}`,
        api.token,
      );
      expect(res.status).toBe(200);
      const csp = res.headers.get("content-security-policy") ?? "";
      expect(csp).toMatch(/(^|;\s*)sandbox(;|$)/);
      expect(csp).toContain("default-src 'none'");
    } finally {
      await api.close();
    }
  });

  it("rejects a token that differs only in length or one character", async () => {
    const dir = await tempDir("ld-sec-token-cmp-");
    const api = await listenApi(dir);
    try {
      const flipped = `${api.token.slice(0, -1)}${api.token.endsWith("A") ? "B" : "A"}`;
      for (const bad of [flipped, `${api.token}x`, api.token.slice(1)]) {
        expect((await apiFetch(`${api.url}/api/health`, bad)).status).toBe(403);
      }
    } finally {
      await api.close();
    }
  });
});

describe("document path rules", () => {
  it("GET /document on a missing file returns 404 and creates nothing", async () => {
    const dir = await tempDir("ld-sec-missing-");
    const missing = path.join(dir, "missing.design.json");
    const api = await listenApi(dir);
    try {
      const res = await apiFetch(`${api.url}/api/document?file=${encodeURIComponent(missing)}`, api.token);
      expect(res.status).toBe(404);
      expect(((await res.json()) as { error: string }).error).toMatch(/^File not found: .*missing\.design\.json$/);
      expect(existsSync(missing)).toBe(false);
    } finally {
      await api.close();
    }
  });

  it("PUT to a non-.design.json path returns 400", async () => {
    const dir = await tempDir("ld-sec-ext-");
    const file = path.join(dir, "notes.json");
    const api = await listenApi(dir);
    try {
      const res = await apiFetch(`${api.url}/api/document`, api.token, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: file, document: createEmptyDocument("Nope") }),
      });
      expect(res.status).toBe(400);
      expect(existsSync(file)).toBe(false);
    } finally {
      await api.close();
    }
  });
});

describe("asset jail", () => {
  it("rejects a symlink that escapes the document directory via API (403) and CLI/MCP export", async () => {
    const docDir = await tempDir("ld-sec-doc-");
    const outsideDir = await tempDir("ld-sec-out-");
    const file = await writeDoc(docDir);
    const secret = path.join(outsideDir, "secret.png");
    await writeFile(secret, TINY_RED_PNG_BYTES);
    const link = path.join(docDir, "link.png");
    await symlink(secret, link);

    expect(() => resolveDocumentAssetPath("link.png", file)).toThrow(AssetPathError);
    expect(() => resolveExportAssetPath("link.png", file)).toThrow(AssetPathError);

    const api = await listenApi(docDir);
    try {
      const res = await apiFetch(
        `${api.url}/api/asset?file=${encodeURIComponent(file)}&src=${encodeURIComponent("link.png")}`,
        api.token,
      );
      expect(res.status).toBe(403);
    } finally {
      await api.close();
    }

    const { addNodes } = await import("../src/core/document.js");
    const { loadDocumentFile } = await import("../src/core/io.js");
    let doc = await loadDocumentFile(file);
    doc = addNodes(doc, [{ type: "image", x: 0, y: 0, width: 16, height: 16, src: "link.png" }]).document;
    await saveDocumentFile(file, doc);
    const out = path.join(docDir, "exported.png");
    await expect(exportPngOp(file, out)).rejects.toThrow(AssetPathError);
    await expect(runCli(["export-png", file, "--out", out])).rejects.toThrow(/outside allowed directories|Image path/);
  });

  it("rejects an absolute path under cwd that is outside the document directory", async () => {
    const docDir = await tempDir("ld-sec-cwd-");
    const file = await writeDoc(docDir);
    const cwdFile = path.join(process.cwd(), "package.json");
    expect(path.isAbsolute(cwdFile)).toBe(true);
    expect(() => resolveDocumentAssetPath(cwdFile, file)).toThrow(AssetPathError);
    expect(() => resolveExportAssetPath(cwdFile, file)).toThrow(AssetPathError);
  });

  it("rejects non-image bytes before embedding", async () => {
    const docDir = await tempDir("ld-sec-bytes-");
    const junk = path.join(docDir, "notes.txt");
    await writeFile(junk, "not an image");
    await expect(fileToDataUrl(junk)).rejects.toThrow(/not a PNG, JPEG, GIF, WebP, or SVG/);
  });

  it("rejects non-image files from /api/asset even inside the document directory", async () => {
    const dir = await tempDir("ld-sec-asset-bytes-");
    const file = await writeDoc(dir);
    await writeFile(path.join(dir, "notes.txt"), "not an image");
    await writeFile(path.join(dir, "notes.png"), "also not an image");
    await writeFile(path.join(dir, "dot.png"), TINY_RED_PNG_BYTES);
    const api = await listenApi(dir);
    try {
      const txt = await apiFetch(
        `${api.url}/api/asset?file=${encodeURIComponent(file)}&src=${encodeURIComponent("notes.txt")}`,
        api.token,
      );
      expect(txt.status).toBe(403);
      await expect(txt.json()).resolves.toMatchObject({
        error: expect.stringMatching(/not a PNG, JPEG, GIF, WebP, or SVG/),
      });

      const disguised = await apiFetch(
        `${api.url}/api/asset?file=${encodeURIComponent(file)}&src=${encodeURIComponent("notes.png")}`,
        api.token,
      );
      expect(disguised.status).toBe(403);

      const ok = await apiFetch(
        `${api.url}/api/asset?file=${encodeURIComponent(file)}&src=${encodeURIComponent("dot.png")}`,
        api.token,
      );
      expect(ok.status).toBe(200);
      expect(ok.headers.get("content-type")).toMatch(/image\/png/);
      expect(Buffer.from(await ok.arrayBuffer())).toEqual(TINY_RED_PNG_BYTES);
    } finally {
      await api.close();
    }
  });

  it("rejects file: srcs", async () => {
    await expect(embedImageSrc("file:///etc/passwd")).rejects.toThrow(/file:/);
    expect(() => resolveDocumentAssetPath("file:///tmp/x.png", "/tmp/doc.design.json")).toThrow(/file:/);
  });
});

describe("new export endpoints use the same host, origin, and token guards", () => {
  const routes = [
    { method: "GET", path: "/api/export/dialog" },
    { method: "POST", path: "/api/document/new", body: "{}" },
    { method: "POST", path: "/api/document/open", body: "{}" },
    { method: "POST", path: "/api/document/open-recent", body: JSON.stringify({ path: "x.design.json" }) },
    { method: "GET", path: "/api/recent" },
    { method: "POST", path: "/api/export/choose-file", body: JSON.stringify({ path: "x.design.json" }) },
    { method: "POST", path: "/api/export/choose-folder", body: JSON.stringify({ path: "x.design.json" }) },
    { method: "POST", path: "/api/export/preview", body: JSON.stringify({ path: "x.design.json", size: "1x" }) },
    { method: "POST", path: "/api/export/review", body: JSON.stringify({ path: "x.design.json" }) },
    { method: "POST", path: "/api/warnings", body: JSON.stringify({ path: "x.design.json" }) },
    { method: "POST", path: "/api/export/png", body: JSON.stringify({ path: "x.design.json", handle: "h" }) },
    { method: "POST", path: "/api/export/svg", body: JSON.stringify({ path: "x.design.json", handle: "h" }) },
    { method: "POST", path: "/api/export/all", body: JSON.stringify({ path: "x.design.json", handle: "h" }) },
  ] as const;

  it("rejects Host: evil.example with 403", async () => {
    const dir = await tempDir("ld-sec-export-host-");
    const api = await listenApi(dir);
    try {
      for (const route of routes) {
        const res = await rawRequest({
          port: api.port,
          path: route.path,
          method: route.method,
          headers: {
            Host: "evil.example",
            [API_TOKEN_HEADER]: api.token,
            ...(route.method === "POST" ? { "Content-Type": "application/json" } : {}),
          },
          body: "body" in route ? route.body : undefined,
        });
        expect(res.status, route.path).toBe(403);
      }
    } finally {
      await api.close();
    }
  });

  it("rejects Origin: http://evil.example with 403", async () => {
    const dir = await tempDir("ld-sec-export-origin-");
    const api = await listenApi(dir);
    try {
      for (const route of routes) {
        const res = await apiFetch(`${api.url}${route.path}`, api.token, {
          method: route.method,
          headers: {
            Origin: "http://evil.example",
            ...(route.method === "POST" ? { "Content-Type": "application/json" } : {}),
          },
          body: "body" in route ? route.body : undefined,
        });
        expect(res.status, route.path).toBe(403);
      }
    } finally {
      await api.close();
    }
  });

  it("rejects a missing token with 401", async () => {
    const dir = await tempDir("ld-sec-export-token-");
    const api = await listenApi(dir);
    try {
      for (const route of routes) {
        const res = await apiFetch(`${api.url}${route.path}`, null, {
          method: route.method,
          headers: route.method === "POST" ? { "Content-Type": "application/json" } : undefined,
          body: "body" in route ? route.body : undefined,
        });
        expect(res.status, route.path).toBe(401);
      }
    } finally {
      await api.close();
    }
  });
});

describe("export_all pattern jail", () => {
  it("rejects a ../ pattern and writes nothing outside outDir", async () => {
    const dir = await tempDir("ld-sec-pattern-");
    const file = await writeDoc(dir);
    const outDir = path.join(dir, "out");
    await mkdir(outDir, { recursive: true });
    const escaped = path.join(dir, "escaped.png");
    const doc = createEmptyDocument({ name: "Icon", frame: { width: 16, height: 16, fill: "#ff0000" } });
    await expect(
      exportAllFrames(doc, { outDir, pattern: "../escaped.{ext}", documentPath: file }),
    ).rejects.toThrow(/relative path without '\.\.'/);
    expect(existsSync(escaped)).toBe(false);
    await expect(exportAllOp(file, { outDir, pattern: "../escaped.{ext}" })).rejects.toThrow();
    expect(existsSync(escaped)).toBe(false);
  });
});

describe("API error responses", () => {
  it("shows the file name only, and hides fs errors behind a fixed message", async () => {
    const dir = await tempDir("ld-sec-errors-");
    await writeFile(path.join(dir, "broken.design.json"), "{ not json", "utf8");
    await mkdir(path.join(dir, "folder.design.json"));
    const api = await listenApi(dir);
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const get = async (name: string) => {
      const res = await apiFetch(`${api.url}/api/document?file=${encodeURIComponent(path.join(dir, name))}`, api.token);
      return { status: res.status, error: ((await res.json()) as { error: string }).error };
    };
    try {
      expect(await get("missing.design.json")).toEqual({ status: 404, error: "File not found: missing.design.json" });
      expect(await get("broken.design.json")).toEqual({ status: 400, error: "Invalid JSON in broken.design.json" });
      expect(await get("folder.design.json")).toEqual({ status: 500, error: "Server error. See terminal." });
      expect(logged).toHaveBeenCalledWith(expect.objectContaining({ code: "EISDIR" }));
    } finally {
      logged.mockRestore();
      await api.close();
    }
  });
});

describe("editor security policy", () => {
  it("only accepts query authentication for asset and event reads", async () => {
    const dir = await tempDir("ld-sec-auth-");
    const file = await writeDoc(dir);
    await writeFile(path.join(dir, "red.png"), TINY_RED_PNG_BYTES);
    const api = await listenApi(dir);
    try {
      const params = new URLSearchParams({ file, token: api.token });
      const endpoint = (route: string) => `${api.url}/api/${route}?${params}`;
      expect((await fetch(endpoint("document"))).status).toBe(401);
      expect((await fetch(endpoint("document"), { method: "PUT" })).status).toBe(401);
      expect((await fetch(endpoint("export/preview"), { method: "POST" })).status).toBe(401);
      expect((await fetch(endpoint("asset"), { method: "POST" })).status).toBe(401);
      expect((await fetch(endpoint("asset") + "&src=red.png")).status).toBe(200);
      const events = await fetch(endpoint("events"));
      expect(events.status).toBe(200);
      await events.body?.cancel();
      expect((await apiFetch(endpoint("document"), api.token)).status).toBe(200);
    } finally {
      await api.close();
    }
  });

  it("keeps production scripts, images and connections local", async () => {
    const api = await listenApi(await tempDir("ld-sec-csp-"));
    try {
      const response = await apiFetch(api.url + "/api/health", api.token);
      const rules = response.headers.get("content-security-policy")?.split("; ");
      expect(rules).toEqual(expect.arrayContaining([
        "default-src 'none'", "script-src 'self'", "connect-src 'self'",
        "img-src 'self' data: blob:", "base-uri 'none'", "form-action 'none'",
      ]));
    } finally {
      await api.close();
    }
  });
});
