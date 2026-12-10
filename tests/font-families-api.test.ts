import { copyFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createEmptyDocument } from "../src/core/document.js";
import { saveDocumentFile } from "../src/core/io.js";
import { apiFetch, listenApi, ROOT, tempDir } from "./helpers.js";

describe("GET /api/font-families", () => {
  it("lists the bundled font first, then the document's fonts", async () => {
    const dir = await tempDir("ld-font-families-");
    await mkdir(path.join(dir, "fonts"), { recursive: true });
    await copyFile(
      path.join(ROOT, "tests/fixtures/fonts/bangers/Bangers-Regular.ttf"),
      path.join(dir, "fonts/Bangers-Regular.ttf"),
    );
    const file = path.join(dir, "f.design.json");
    await saveDocumentFile(file, createEmptyDocument("Fonts"));
    const api = await listenApi(dir);
    try {
      const res = await apiFetch(`${api.url}/api/font-families?file=${encodeURIComponent(file)}`, api.token);
      expect(res.status).toBe(200);
      const { families } = (await res.json()) as { families: string[] };
      expect(families[0]).toBe("Inter");
      expect(families).toContain("Bangers");
      expect(new Set(families).size).toBe(families.length);
    } finally {
      await api.close();
    }
  });

  it("refuses a document outside the workspace", async () => {
    const dir = await tempDir("ld-font-families-jail-");
    const outside = await tempDir("ld-font-families-outside-");
    const file = path.join(outside, "o.design.json");
    await saveDocumentFile(file, createEmptyDocument("Outside"));
    const api = await listenApi(dir);
    try {
      const res = await apiFetch(`${api.url}/api/font-families?file=${encodeURIComponent(file)}`, api.token);
      expect(res.status).toBe(403);
      expect((await apiFetch(`${api.url}/api/font-families`, api.token)).status).toBe(400);
    } finally {
      await api.close();
    }
  });
});
