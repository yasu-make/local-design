import { expect, test } from "vitest";
import { createEmptyDocument } from "../src/core/document";
import { DocumentHistory, HISTORY_LIMIT } from "../src/core/history";
import { handoffSchema, MAX_HANDOFF_BYTES, parseHandoff, validFilePath } from "../src/core/handoff";
import { clearExpired } from "../src/editor/handoff";

test("handoff owns the history on both sides of the current revision", () => {
  const history = new DocumentHistory(createEmptyDocument("first"));
  history.commit(createEmptyDocument("second"));
  history.commit(createEmptyDocument("third"));
  history.undo();
  const snapshot = history.snapshot();
  const restored = DocumentHistory.restore(snapshot);
  snapshot.past[0].name = "changed";
  expect(restored.document.name).toBe("second");
  expect(restored.undo().name).toBe("first");
  expect(restored.redo().name).toBe("second");
  expect(restored.redo().name).toBe("third");
  expect(history.document.name).toBe("second");
});

test("handoff rejects malformed stamps, histories, views and extra fields", () => {
  const history = new DocumentHistory(createEmptyDocument("doc")).snapshot();
  const data = { history, filePath: "/a.design.json", stamp: "a".repeat(64), dirty: true,
    conflict: null, selectedIds: [], selectedFrameId: null, view: { zoom: 1, pan: { x: 80, y: 80 } } };
  expect(handoffSchema.safeParse(data).success).toBe(true);
  for (const patch of [{ stamp: "" }, { conflict: "bad" }, { history: { ...history, current: {} } },
    { history: { ...history, past: Array(HISTORY_LIMIT + 1).fill(history.current) } },
    { view: { ...data.view, zoom: Infinity } }, { token: "extra" }]) {
    expect(handoffSchema.safeParse({ ...data, ...patch }).success).toBe(false);
  }
});

test("clean only expired or malformed handoff entries", () => {
  const prefix = "local-design:handoff:";
  const entry = (expires: number) => JSON.stringify({ expires, ciphertext: "a".repeat(32) });
  const map = new Map([["other", "abc"], [prefix + "old", entry(20)], [prefix + "far", entry(999999)],
    [prefix + "bad", "{"], [prefix + "missing", '{"expires":21}'], [prefix + "live", entry(21)]]);
  clearExpired({ length: map.size, key: (i: number) => [...map.keys()][i],
    getItem: (key: string) => map.get(key) ?? null, removeItem: (key: string) => map.delete(key) }, 20);
  expect([...map.keys()]).toEqual(["other", prefix + "live"]);
});

test("handoff bounds serialized input before validating documents", () => {
  expect(parseHandoff('{"filePath":null}')).toEqual({ filePath: null });
  const tooDeep = "[".repeat(130) + "]".repeat(130);
  for (const raw of [null, {}, " ".repeat(MAX_HANDOFF_BYTES + 1), tooDeep, '{"__proto__":{}}']) {
    expect(() => parseHandoff(raw)).toThrow();
  }
  const history = new DocumentHistory(createEmptyDocument("Document")).snapshot();
  const data = { history, filePath: "/a.design.json", stamp: "a".repeat(64), dirty: true,
    conflict: null, selectedIds: [], selectedFrameId: null, view: { zoom: 1, pan: { x: 80, y: 80 } } };
  const json = JSON.stringify(data);
  expect(parseHandoff(json)).toEqual(data);
  for (const key of ["__proto__", "constructor", "prototype"]) {
    expect(() => parseHandoff(json.replace('"current":{', '"current":{"' + key + '":{},'))).toThrow();
  }
});

test("document path inputs reject traversal, controls and non-design files", () => {
  expect(validFilePath("/work/日本語 & icon.design.json")).toBe(true);
  for (const value of [null, [], "x.json", "../a.design.json", "C:\\work\\..\\b.design.json",
    "a\u0000.design.json", "a".repeat(4097) + ".design.json"]) expect(validFilePath(value)).toBe(false);
});
