import { expect, test } from "vitest";
import { createEmptyDocument } from "../src/core/document";
import { DocumentHistory, HISTORY_LIMIT } from "../src/core/history";
import { handoffSchema } from "../src/core/handoff";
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
  const map = new Map([["other", "abc"], [prefix + "old", '{"expires":20}'],
    [prefix + "bad", "{"], [prefix + "live", '{"expires":21}']]);
  clearExpired({ length: map.size, key: (i: number) => [...map.keys()][i],
    getItem: (key: string) => map.get(key) ?? null, removeItem: (key: string) => map.delete(key) }, 20);
  expect([...map.keys()]).toEqual(["other", prefix + "live"]);
});
