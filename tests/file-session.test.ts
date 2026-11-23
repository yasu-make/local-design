import { existsSync } from "node:fs";
import { readFile, symlink, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { addNodes, createEmptyDocument, firstFrame } from "../src/core/document.js";
import { saveDocumentFile } from "../src/core/io.js";
import { resolveRealPath } from "../src/core/paths.js";
import { ensureDesignJsonPath } from "../src/server/document-session.js";
import type { NativeDialogResult, NativeDialogRunner } from "../src/server/export-destination.js";
import { RecentFilesStore } from "../src/server/recent-files.js";
import { apiFetch, listenApi, tempDir } from "./helpers.js";

function expectedPath(filePath: string): string {
  return resolveRealPath(filePath);
}

function stubDialog(result: NativeDialogResult): NativeDialogRunner {
  return async () => result;
}

function emptyDoc(name = "Untitled") {
  return createEmptyDocument({ name, frame: { width: 800, height: 600, fill: "#ffffff" } });
}

describe("ensureDesignJsonPath", () => {
  it("appends or replaces so the path ends with .design.json", () => {
    expect(ensureDesignJsonPath("/tmp/Untitled")).toBe(expectedPath("/tmp/Untitled.design.json"));
    expect(ensureDesignJsonPath("/tmp/Untitled.json")).toBe(expectedPath("/tmp/Untitled.design.json"));
    expect(ensureDesignJsonPath("/tmp/Untitled.design.json")).toBe(expectedPath("/tmp/Untitled.design.json"));
  });
});

describe("document new/open dialogs", () => {
  it("new via stubbed dialog returns a handle and rejects raw outside paths", async () => {
    const workspace = await tempDir("ld-session-ws-");
    const outside = await tempDir("ld-session-out-");
    const created = path.join(outside, "picked.design.json");
    const raw = path.join(outside, "raw.design.json");
    const api = await listenApi(workspace, {
      dialogRunner: stubDialog({ status: "ok", path: created, existed: false }),
    });
    try {
      const blocked = await apiFetch(`${api.url}/api/document`, api.token, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: raw, document: emptyDoc("Raw") }),
      });
      expect(blocked.status).toBe(403);
      expect(existsSync(raw)).toBe(false);

      const createdRes = await apiFetch(`${api.url}/api/document/new`, api.token, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      expect(createdRes.status).toBe(200);
      const body = (await createdRes.json()) as {
        status: string;
        handle: string;
        path: string;
        document: { pages: unknown[] };
      };
      expect(body.status).toBe("ok");
      expect(body.handle).toBeTruthy();
      expect(body.path).toBe(expectedPath(created));
      expect(body.document.pages).toHaveLength(1);
      expect(existsSync(created)).toBe(true);

      const loaded = await apiFetch(`${api.url}/api/document?file=${encodeURIComponent(created)}`, api.token);
      expect(loaded.status).toBe(200);
      const viaHandle = await apiFetch(`${api.url}/api/document?handle=${encodeURIComponent(body.handle)}`, api.token);
      expect(viaHandle.status).toBe(200);
    } finally {
      await api.close();
    }
  });

  it("open via stubbed dialog returns a handle", async () => {
    const workspace = await tempDir("ld-session-open-ws-");
    const outside = await tempDir("ld-session-open-out-");
    const file = path.join(outside, "existing.design.json");
    const seeded = addNodes(emptyDoc("Existing"), [
      { type: "rect", name: "Box", x: 8, y: 8, width: 16, height: 16, fill: "#ff0000" },
    ]);
    await saveDocumentFile(file, seeded.document);
    const api = await listenApi(workspace, {
      dialogRunner: stubDialog({ status: "ok", path: file, existed: true }),
    });
    try {
      const opened = await apiFetch(`${api.url}/api/document/open`, api.token, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      expect(opened.status).toBe(200);
      const body = (await opened.json()) as { handle: string; path: string; document: typeof seeded.document };
      expect(body.handle).toBeTruthy();
      expect(body.path).toBe(expectedPath(file));
      expect(firstFrame(body.document).children[0]?.name).toBe("Box");
    } finally {
      await api.close();
    }
  });

  it("enforces .design.json on new and rejects a non-design open", async () => {
    const workspace = await tempDir("ld-session-ext-ws-");
    const outside = await tempDir("ld-session-ext-out-");
    const bare = path.join(outside, "notes");
    const api = await listenApi(workspace, {
      dialogRunner: stubDialog({ status: "ok", path: bare, existed: false }),
    });
    try {
      const created = await apiFetch(`${api.url}/api/document/new`, api.token, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const body = (await created.json()) as { path: string };
      expect(body.path).toBe(expectedPath(`${bare}.design.json`));
      expect(existsSync(`${bare}.design.json`)).toBe(true);
    } finally {
      await api.close();
    }

    const other = path.join(outside, "notes.txt");
    await writeFile(other, "nope");
    const openApi = await listenApi(workspace, {
      dialogRunner: stubDialog({ status: "ok", path: other, existed: true }),
    });
    try {
      const opened = await apiFetch(`${openApi.url}/api/document/open`, openApi.token, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      expect(opened.status).toBe(400);
    } finally {
      await openApi.close();
    }
  });
});

describe("switching flushes a pending save", () => {
  it("writes the previous document before opening a new file", async () => {
    const workspace = await tempDir("ld-session-flush-");
    const current = path.join(workspace, "current.design.json");
    await saveDocumentFile(current, emptyDoc("Current"));
    const next = path.join(workspace, "next.design.json");
    const dirty = addNodes(emptyDoc("Current"), [
      { type: "rect", name: "Pending", x: 4, y: 4, width: 10, height: 10, fill: "#00ff00" },
    ]).document;
    const api = await listenApi(workspace, {
      dialogRunner: stubDialog({ status: "ok", path: next, existed: false }),
    });
    try {
      const created = await apiFetch(`${api.url}/api/document/new`, api.token, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ save: { path: current, document: dirty } }),
      });
      expect(created.status).toBe(200);
      const saved = JSON.parse(await readFile(current, "utf8")) as typeof dirty;
      expect(firstFrame(saved).children[0]?.name).toBe("Pending");
      expect(existsSync(next)).toBe(true);
    } finally {
      await api.close();
    }
  });

  it("does not switch when the pending save is invalid", async () => {
    const workspace = await tempDir("ld-session-flush-fail-");
    const current = path.join(workspace, "current.design.json");
    await saveDocumentFile(current, emptyDoc("Current"));
    const next = path.join(workspace, "next.design.json");
    let dialogs = 0;
    const api = await listenApi(workspace, {
      dialogRunner: async () => {
        dialogs += 1;
        return { status: "ok", path: next, existed: false };
      },
    });
    try {
      const failed = await apiFetch(`${api.url}/api/document/new`, api.token, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ save: { path: current, document: { name: "nope" } } }),
      });
      expect(failed.status).toBe(400);
      expect(dialogs).toBe(0);
      expect(existsSync(next)).toBe(false);
      const saved = JSON.parse(await readFile(current, "utf8")) as ReturnType<typeof emptyDoc>;
      expect(firstFrame(saved).children).toHaveLength(0);
    } finally {
      await api.close();
    }
  });
});

describe("recent files", () => {
  it("persists, caps at 8, and drops missing files", async () => {
    const dir = await tempDir("ld-recent-");
    const storePath = path.join(dir, "recent.json");
    const store = new RecentFilesStore(storePath);
    const files: string[] = [];
    for (let i = 1; i <= 9; i += 1) {
      const file = path.join(dir, `f${i}.design.json`);
      await saveDocumentFile(file, emptyDoc(`F${i}`));
      files.push(file);
      await store.record(file);
    }
    let listed = await store.list();
    expect(listed).toHaveLength(8);
    expect(listed[0]).toBe(expectedPath(files[8]));
    expect(listed).not.toContain(expectedPath(files[0]));

    await unlink(files[8]);
    listed = await store.list();
    expect(listed).toHaveLength(7);
    expect(listed).not.toContain(expectedPath(files[8]));
    const written = JSON.parse(await readFile(storePath, "utf8")) as { files: string[] };
    expect(written.files).toEqual(listed);
  });

  it("allows a recent file outside the workspace and rejects a path that is not recent", async () => {
    const workspace = await tempDir("ld-recent-ws-");
    const outside = await tempDir("ld-recent-out-");
    const recentFile = path.join(outside, "recent.design.json");
    const other = path.join(outside, "other.design.json");
    await saveDocumentFile(recentFile, emptyDoc("Recent"));
    await saveDocumentFile(other, emptyDoc("Other"));
    const recentPath = path.join(workspace, "recent.json");
    const store = new RecentFilesStore(recentPath);
    await store.record(recentFile);
    const api = await listenApi(workspace, { recentPath });
    try {
      const ok = await apiFetch(`${api.url}/api/document?file=${encodeURIComponent(recentFile)}`, api.token);
      expect(ok.status).toBe(200);
      const denied = await apiFetch(`${api.url}/api/document?file=${encodeURIComponent(other)}`, api.token);
      expect(denied.status).toBe(403);

      const opened = await apiFetch(`${api.url}/api/document/open-recent`, api.token, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: recentFile }),
      });
      expect(opened.status).toBe(200);
      const listed = await apiFetch(`${api.url}/api/recent`, api.token);
      const body = (await listed.json()) as { files: Array<{ path: string; name: string }> };
      expect(body.files[0]?.path).toBe(expectedPath(recentFile));
      expect(body.files[0]?.name).toBe("recent.design.json");
    } finally {
      await api.close();
    }
  });

  it("matches a recent file through a directory symlink and rejects a sibling that is not recent", async () => {
    const workspace = await tempDir("ld-sym-ws-");
    const realRoot = await tempDir("ld-sym-real-");
    const linkRoot = await tempDir("ld-sym-link-");
    const linkedDir = path.join(linkRoot, "via-link");
    await symlink(realRoot, linkedDir, "dir");

    const recentLinked = path.join(linkedDir, "keep.design.json");
    const otherLinked = path.join(linkedDir, "skip.design.json");
    await saveDocumentFile(recentLinked, emptyDoc("Keep"));
    await saveDocumentFile(otherLinked, emptyDoc("Skip"));

    const recentReal = expectedPath(recentLinked);
    const otherReal = expectedPath(otherLinked);
    expect(recentLinked).not.toBe(recentReal);
    expect(otherLinked).not.toBe(otherReal);

    const recentPath = path.join(workspace, "recent.json");
    const store = new RecentFilesStore(recentPath);
    await store.record(recentLinked);
    expect(await store.list()).toEqual([recentReal]);

    const api = await listenApi(workspace, { recentPath });
    try {
      const viaLink = await apiFetch(
        `${api.url}/api/document?file=${encodeURIComponent(recentLinked)}`,
        api.token,
      );
      expect(viaLink.status).toBe(200);
      expect(((await viaLink.json()) as { path: string }).path).toBe(recentReal);

      const viaReal = await apiFetch(
        `${api.url}/api/document?file=${encodeURIComponent(recentReal)}`,
        api.token,
      );
      expect(viaReal.status).toBe(200);

      const deniedLink = await apiFetch(
        `${api.url}/api/document?file=${encodeURIComponent(otherLinked)}`,
        api.token,
      );
      expect(deniedLink.status).toBe(403);

      const deniedReal = await apiFetch(
        `${api.url}/api/document?file=${encodeURIComponent(otherReal)}`,
        api.token,
      );
      expect(deniedReal.status).toBe(403);

      const opened = await apiFetch(`${api.url}/api/document/open-recent`, api.token, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: recentLinked }),
      });
      expect(opened.status).toBe(200);
      expect(((await opened.json()) as { path: string }).path).toBe(recentReal);
    } finally {
      await api.close();
    }
  });
});
