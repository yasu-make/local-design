import { DocumentSessionStore } from "../src/server/document-session.js";
import { existsSync } from "node:fs";
import { readFile, symlink, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { addNodes, createEmptyDocument, firstFrame } from "../src/core/document.js";
import { DocumentNotFoundError, loadDocumentFile, saveDocumentFile } from "../src/core/io.js";
import { resolveRealPath } from "../src/core/paths.js";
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

describe("loadDocumentFile", () => {
  it("throws DocumentNotFoundError with the path for a missing file", async () => {
    const missing = path.join(await tempDir("ld-missing-"), "gone.design.json");
    const error = await loadDocumentFile(missing).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(DocumentNotFoundError);
    expect((error as Error).message).toBe(`File not found: ${missing}`);
  });
});

describe("document new/open dialogs", () => {
  it("new via stubbed dialog allows the chosen path and rejects raw outside paths", async () => {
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
        path: string;
        document: { pages: unknown[] };
      };
      expect(body.status).toBe("ok");
      expect(body.path).toBe(expectedPath(created));
      expect(body.document.pages).toHaveLength(1);
      expect(existsSync(created)).toBe(true);

      const loaded = await apiFetch(`${api.url}/api/document?file=${encodeURIComponent(created)}`, api.token);
      expect(loaded.status).toBe(200);
    } finally {
      await api.close();
    }
  });

  it("open via stubbed dialog returns the document", async () => {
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
      const body = (await opened.json()) as { path: string; document: typeof seeded.document };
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

    const kept = addNodes(emptyDoc("Notes"), [
      { type: "rect", name: "Keep", x: 0, y: 0, width: 4, height: 4, fill: "#000000" },
    ]).document;
    await saveDocumentFile(`${bare}.design.json`, kept);
    const againApi = await listenApi(workspace, {
      dialogRunner: stubDialog({ status: "ok", path: bare, existed: false }),
    });
    try {
      const again = await apiFetch(`${againApi.url}/api/document/new`, againApi.token, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      expect(again.status).toBe(409);
      const onDisk = JSON.parse(await readFile(`${bare}.design.json`, "utf8")) as typeof kept;
      expect(firstFrame(onDisk).children[0]?.name).toBe("Keep");
    } finally {
      await againApi.close();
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

describe("new document in a folder", () => {
  it("answers 400 without the path when the dialog returns a folder", async () => {
    const workspace = await tempDir("ld-session-folder-ws-");
    const picked = await tempDir("ld-session-folder-");
    const api = await listenApi(workspace, { dialogRunner: stubDialog({ status: "ok", path: picked, existed: true }) });
    try {
      const res = await apiFetch(`${api.url}/api/document/new`, api.token, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "Save location must be a file, not a folder" });
      expect(existsSync(`${picked}.design.json`)).toBe(false);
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

describe("dropped documents", () => {
  it("imports only validated contents and never writes to a supplied path", async () => {
    const workspace = await tempDir("ld-import-");
    const original = path.join(workspace, "original.design.json");
    await saveDocumentFile(original, emptyDoc("Original"));
    const api = await listenApi(workspace);
    const send = (document: unknown) => apiFetch(api.url + "/api/document/import", api.token, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: original, document }),
    });
    try {
      expect((await send({})).status).toBe(400);
      const { path: copy } = await (await send(emptyDoc("Copy"))).json();
      expect((await loadDocumentFile(copy)).name).toBe("Copy");
      expect((await loadDocumentFile(original)).name).toBe("Original");
      expect(path.dirname(copy)).not.toBe(resolveRealPath(workspace));
    } finally {
      await api.close();
    }
  });

  it("requires a valid existing design file before admitting a native drop", async () => {
    const dir = await tempDir("ld-picked-");
    const store = new DocumentSessionStore(stubDialog({ status: "cancel" }), new RecentFilesStore(path.join(dir, "recent.json")));
    const wrong = path.join(dir, "wrong.json");
    const invalid = path.join(dir, "broken.design.json");
    await saveDocumentFile(wrong, emptyDoc());
    await writeFile(invalid, "{}");
    for (const file of [wrong, invalid, path.join(dir, "missing.design.json"), "relative.design.json"]) {
      await expect(store.openPicked(file)).rejects.toThrow();
      expect(store.isAllowed(file)).toBe(false);
    }
  });
});

it("requires a valid base stamp and serializes competing saves to the same file", async () => {
  const dir = await tempDir("ld-stamp-");
  const file = path.join(dir, "stamp.design.json");
  const original = emptyDoc("Original");
  await saveDocumentFile(file, original);
  const api = await listenApi(dir);
  const url = api.url + "/api/document";
  const put = (baseStamp: unknown, name: string) => apiFetch(url, api.token, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path: file, baseStamp, document: { ...original, name } }),
  });
  try {
    for (const bad of [undefined, "", null, false, "bad", 123]) expect((await put(bad, "Invalid")).status).toBe(400);
    expect((await put("0".repeat(64), "Stale")).status).toBe(409);
    expect((await loadDocumentFile(file)).name).toBe("Original");
    const response = await apiFetch(url + "?file=" + encodeURIComponent(file), api.token);
    const { stamp } = await response.json() as { stamp: string };
    const saves = await Promise.all([put(stamp, "First"), put(stamp, "Second")]);
    expect(saves.map(res => res.status).sort()).toEqual([200, 409]);
    const saved = await saves.find(res => res.ok)!.json() as { stamp: string };
    expect(await saves.find(res => !res.ok)!.json()).toMatchObject({ stamp: saved.stamp });
    expect((await loadDocumentFile(file)).name).toBe(saves[0].ok ? "First" : "Second");
  } finally {
    await api.close();
  }
});

it("transfers only an exact authorized path and rejects replacement symlinks", async () => {
  const dir = await tempDir("ld-transfer-");
  const recent = new RecentFilesStore(path.join(dir, "recent.json"));
  const session = () => new DocumentSessionStore(stubDialog({ status: "cancel" }), recent);
  const source = session(), destination = session();
  const a = path.join(dir, "a.design.json"), b = path.join(dir, "b.design.json");
  await saveDocumentFile(a, emptyDoc("A"));
  await saveDocumentFile(b, emptyDoc("B"));
  const { path: picked } = await source.openPicked(a);
  expect(() => destination.admitTransfer(source, expectedPath(b))).toThrow();
  destination.admitTransfer(source, picked);
  expect(destination.isAllowed(picked)).toBe(true);
  await unlink(a);
  await symlink(b, a);
  expect(() => session().admitTransfer(source, picked)).toThrow();
  expect(destination.isAllowed(picked)).toBe(false);
  expect(recent.includes(b)).toBe(false);
});

it("keeps both recent entries when separate windows open files together", async () => {
  const dir = await tempDir("ld-recent-windows-");
  const recentPath = path.join(dir, "recent.json");
  const first = new RecentFilesStore(recentPath);
  const second = new RecentFilesStore(recentPath);
  const a = path.join(dir, "a.design.json"), b = path.join(dir, "b.design.json");
  await saveDocumentFile(a, emptyDoc("A"));
  await saveDocumentFile(b, emptyDoc("B"));
  await Promise.all([first.record(a), second.record(b)]);
  expect(await first.list()).toEqual([expectedPath(b), expectedPath(a)]);
});
