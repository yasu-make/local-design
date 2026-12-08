import { describe, expect, it } from "vitest";
import { addNodes, createEmptyDocument, groupNodes, updateNodes } from "../src/core/document.js";
import {
  contextMenuItems,
  modShortcut,
  type ContextMenuEntry,
  type ContextMenuState,
} from "../src/editor/contextMenuItems.js";
import { COPY } from "../src/editor/copy.js";
import { TINY_RED_PNG } from "./helpers.js";

function idsOf(entries: ContextMenuEntry[]): string[] {
  return entries.flatMap((entry) => (entry.type === "item" ? [entry.id] : []));
}

function item(
  entries: ContextMenuEntry[],
  id: string,
): Extract<ContextMenuEntry, { type: "item" }> {
  const found = entries.find((entry) => entry.type === "item" && entry.id === id);
  if (!found || found.type !== "item") throw new Error(`missing item ${id}`);
  return found;
}

function twoRects() {
  return addNodes(createEmptyDocument("Menu"), [
    { type: "rect", name: "A", x: 10, y: 10, width: 40, height: 30, fill: "#E03131" },
    { type: "rect", name: "B", x: 80, y: 10, width: 40, height: 30, fill: "#1971C2" },
  ]);
}

function menu(partial: Partial<ContextMenuState> & Pick<ContextMenuState, "document" | "selectedIds">) {
  return contextMenuItems({
    canUndo: false,
    canRedo: false,
    modKey: "⌘",
    ...partial,
  });
}

describe("contextMenuItems", () => {
  it("empty canvas shows history and export frame, not node actions", () => {
    const { document } = twoRects();
    const entries = menu({ document, selectedIds: [] });
    expect(idsOf(entries)).toEqual(["undo", "redo", "export"]);
    expect(item(entries, "undo").disabled).toBe(true);
    expect(item(entries, "redo").disabled).toBe(true);
    expect(item(entries, "undo").shortcut).toBe("⌘Z");
    expect(item(entries, "redo").shortcut).toBe("⌘⇧Z");
    expect(item(entries, "export").label).toBe(COPY.exportFrame);
    expect(idsOf(entries)).not.toContain("duplicate");
    expect(idsOf(entries)).not.toContain("delete");
    expect(idsOf(entries)).not.toContain("group");
  });

  it("enables undo and redo when history is available", () => {
    const { document } = twoRects();
    const entries = menu({ document, selectedIds: [], canUndo: true, canRedo: true });
    expect(item(entries, "undo").disabled).toBe(false);
    expect(item(entries, "redo").disabled).toBe(false);
  });

  it("single node shows edit, arrange, visibility, delete, and export selection", () => {
    const { document, nodes } = twoRects();
    const bottom = nodes[0];
    const entries = menu({ document, selectedIds: [bottom.id] });
    expect(idsOf(entries)).toEqual([
      "undo",
      "redo",
      "duplicate",
      "group",
      "bringForward",
      "sendBackward",
      "flipHorizontal",
      "flipVertical",
      "hide",
      "lock",
      "delete",
      "export",
    ]);
    expect(item(entries, "duplicate").shortcut).toBe("⌘D");
    expect(item(entries, "group").shortcut).toBe("⌘G");
    expect(item(entries, "delete").shortcut).toBe("Del");
    expect(item(entries, "export").label).toBe(COPY.exportSelection);
    expect(item(entries, "bringForward").disabled).toBe(false);
    expect(item(entries, "sendBackward").disabled).toBe(true);
    expect(idsOf(entries)).not.toContain("ungroup");
    expect(idsOf(entries)).not.toContain("booleanUnion");
  });

  it("uses Ctrl shortcuts off Mac", () => {
    const { document, nodes } = twoRects();
    const entries = menu({ document, selectedIds: [nodes[0].id], modKey: "Ctrl" });
    expect(item(entries, "duplicate").shortcut).toBe("Ctrl+D");
    expect(item(entries, "undo").shortcut).toBe("Ctrl+Z");
    expect(item(entries, "redo").shortcut).toBe("Ctrl+Shift+Z");
    expect(item(entries, "group").shortcut).toBe("Ctrl+G");
  });

  it("multi-select shows group and boolean ops, not ungroup", () => {
    const { document, nodes } = twoRects();
    const entries = menu({ document, selectedIds: nodes.map((node) => node.id) });
    expect(idsOf(entries)).toContain("duplicate");
    expect(idsOf(entries)).toContain("group");
    expect(idsOf(entries)).toContain("delete");
    expect(idsOf(entries)).toContain("booleanUnion");
    expect(idsOf(entries)).toContain("booleanSubtract");
    expect(idsOf(entries)).toContain("booleanIntersect");
    expect(idsOf(entries)).toContain("booleanExclude");
    expect(idsOf(entries)).not.toContain("ungroup");
    expect(item(entries, "bringForward").disabled).toBe(true);
    expect(item(entries, "sendBackward").disabled).toBe(true);
  });

  it("siblings get align (2+) and distribute (3+) with Figma shortcuts", () => {
    const { document, nodes } = twoRects();
    const two = menu({ document, selectedIds: nodes.map((node) => node.id) });
    expect(idsOf(two)).toEqual(expect.arrayContaining(["alignLeft", "alignCenter", "alignRight", "alignTop", "alignMiddle", "alignBottom"]));
    expect(idsOf(two)).not.toContain("distributeHorizontal");
    expect(item(two, "alignLeft").shortcut).toBe("⌥A");
    const single = menu({ document, selectedIds: [nodes[0].id] });
    expect(idsOf(single)).not.toContain("alignLeft");
  });

  it("disables Group when the selection spans different parents", () => {
    const { document, nodes } = twoRects();
    const grouped = groupNodes(document, [nodes[0].id]);
    const mixed = menu({ document: grouped.document, selectedIds: [nodes[0].id, nodes[1].id] });
    expect(item(mixed, "group").disabled).toBe(true);
    const siblings = menu({ document, selectedIds: nodes.map((node) => node.id) });
    expect(item(siblings, "group").disabled).toBe(false);
  });

  it("group target shows ungroup and hides boolean ops", () => {
    const { document, nodes } = twoRects();
    const grouped = groupNodes(
      document,
      nodes.map((node) => node.id),
    );
    const entries = menu({ document: grouped.document, selectedIds: [grouped.group.id] });
    expect(idsOf(entries)).toContain("ungroup");
    expect(item(entries, "ungroup").shortcut).toBe("⌘⇧G");
    expect(idsOf(entries)).toContain("group");
    expect(idsOf(entries)).toContain("duplicate");
    expect(idsOf(entries)).toContain("delete");
    expect(idsOf(entries)).not.toContain("booleanUnion");
    expect(item(entries, "export").label).toBe(COPY.exportSelection);
  });

  it("shows show/unlock when the node is hidden and locked", () => {
    const { document, nodes } = twoRects();
    const hidden = updateNodes(document, [
      { id: nodes[0].id, patch: { visible: false, locked: true } },
    ]);
    const entries = menu({ document: hidden, selectedIds: [nodes[0].id] });
    expect(idsOf(entries)).toContain("show");
    expect(idsOf(entries)).toContain("unlock");
    expect(idsOf(entries)).not.toContain("hide");
    expect(idsOf(entries)).not.toContain("lock");
  });

  it("hides boolean ops for text or image in the selection", () => {
    const seeded = addNodes(createEmptyDocument("Mixed"), [
      { type: "rect", x: 0, y: 0, width: 20, height: 20, fill: "#111111" },
      { type: "text", x: 30, y: 0, width: 40, height: 16, content: "Hi" },
    ]);
    const entries = menu({
      document: seeded.document,
      selectedIds: seeded.nodes.map((node) => node.id),
    });
    expect(idsOf(entries)).not.toContain("booleanUnion");
  });

  it("shows Vectorize only for a single image", () => {
    const seeded = addNodes(createEmptyDocument("Image"), [
      { type: "image", src: TINY_RED_PNG, x: 0, y: 0, width: 20, height: 20 },
      { type: "rect", x: 30, y: 0, width: 20, height: 20, fill: "#111111" },
    ]);
    const [image, rect] = seeded.nodes;
    const document = seeded.document;
    expect(item(menu({ document, selectedIds: [image.id] }), "vectorize").label).toBe(COPY.vectorize);
    expect(idsOf(menu({ document, selectedIds: [rect.id] }))).not.toContain("vectorize");
    expect(idsOf(menu({ document, selectedIds: [image.id, rect.id] }))).not.toContain("vectorize");
    expect(idsOf(menu({ document, selectedIds: [] }))).not.toContain("vectorize");
  });
});

describe("modShortcut", () => {
  it("formats mac and other modifiers", () => {
    expect(modShortcut("⌘", "D")).toBe("⌘D");
    expect(modShortcut("⌘", "G", true)).toBe("⌘⇧G");
    expect(modShortcut("Ctrl", "D")).toBe("Ctrl+D");
    expect(modShortcut("Ctrl", "G", true)).toBe("Ctrl+Shift+G");
  });
});
