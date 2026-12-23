import path from "node:path";
import { describe, expect, it } from "vitest";
import { addNodes, createEmptyDocument } from "../src/core/document.js";
import { frameWarningsOp } from "../src/core/frame-warnings.js";
import { saveDocumentFile } from "../src/core/io.js";
import { apiFetch, listenApi, readPngSize, rgbaPng, tempDir } from "./helpers.js";

async function post(api: { url: string; token: string }, route: string, body: unknown): Promise<Response> {
  return apiFetch(`${api.url}${route}`, api.token, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("editor warnings and review routes", () => {
  it("returns frame warnings and the small-size review PNG for documents in the workspace", async () => {
    const dir = await tempDir("ld-warnings-api-");
    const file = path.join(dir, "w.design.json");
    const base = createEmptyDocument({ frame: { width: 640, height: 360, fill: "#ffffff" } });
    const { document, nodes } = addNodes(base, [{ type: "rect", x: 1, y: 100, width: 80, height: 80, fill: "#000000" }]);
    await saveDocumentFile(file, document);
    const frameId = document.pages[0].frames[0].id;
    const api = await listenApi(dir);
    try {
      const warnings = await post(api, "/api/warnings", { path: file, frameId });
      expect(warnings.status).toBe(200);
      const body = (await warnings.json()) as { frameId: string; warnings: Array<{ code: string; suggest?: { id: string } }> };
      expect(body.frameId).toBe(frameId);
      expect(body.warnings.find((warning) => warning.code === "near_edge")?.suggest?.id).toBe(nodes[0].id);

      const review = await post(api, "/api/export/review", { path: file, frameId });
      expect(review.status).toBe(200);
      expect(review.headers.get("content-type")).toMatch(/image\/png/);
      // 320w, 160w, and a 160w gray copy side by side.
      const width = 24 + 320 + 24 + 160 + 24 + 160 + 24;
      expect(review.headers.get("x-export-width")).toBe(String(width));
      expect(readPngSize(Buffer.from(await review.arrayBuffer())).width).toBe(width);

      const missing = await post(api, "/api/warnings", { path: file, frameId: "nope" });
      expect(missing.status).toBe(400);
      expect(((await missing.json()) as { error: string }).error).toMatch(/Frame not found/);
    } finally {
      await api.close();
    }
  });

  it("returns the same contrast warnings over an image as the core check", async () => {
    const dir = await tempDir("ld-image-warnings-");
    const file = path.join(dir, "image.design.json");
    const png = rgbaPng(8, 8, () => [22, 22, 22, 255]);
    const { document } = addNodes(createEmptyDocument(), [
      { type: "image", x: 0, y: 0, width: 500, height: 200, src: "data:image/png;base64," + png.toString("base64") },
      { type: "text", x: 40, y: 40, content: "Dark", fontSize: 36, fill: "#222222" },
    ]);
    await saveDocumentFile(file, document);
    const expected = await frameWarningsOp(file);
    expect(expected.warnings.some(warning => warning.code === "low_contrast")).toBe(true);
    const api = await listenApi(dir);
    try {
      const response = await post(api, "/api/warnings", { path: file });
      expect(await response.json()).toEqual(expected);
    } finally {
      await api.close();
    }
  });

  it("refuses documents outside the workspace and non-document paths", async () => {
    const dir = await tempDir("ld-warnings-jail-");
    const outside = await tempDir("ld-warnings-outside-");
    const file = path.join(outside, "o.design.json");
    await saveDocumentFile(file, createEmptyDocument({ frame: { width: 64, height: 64 } }));
    const api = await listenApi(dir);
    try {
      for (const route of ["/api/warnings", "/api/export/review"]) {
        expect((await post(api, route, { path: file })).status, route).toBe(403);
        expect((await post(api, route, { path: path.join(dir, "../etc/passwd") })).status, route).toBe(400);
        expect((await post(api, route, {})).status, route).toBe(400);
      }
    } finally {
      await api.close();
    }
  });
});
