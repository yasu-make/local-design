import { findNode, findNodeLocation } from "../core/document";
import type { DesignDocument, DesignNode } from "../core/types";
import { COPY } from "./copy";

/**
 * Action ids the menu can emit. Add a new id here, a row in `MENU_ITEMS`,
 * a label in `copy.ts`, and a case in the App dispatcher.
 */
export type ContextMenuActionId =
  | "undo"
  | "redo"
  | "duplicate"
  | "group"
  | "ungroup"
  | "bringForward"
  | "sendBackward"
  | "flipHorizontal"
  | "flipVertical"
  | "vectorize"
  | "booleanUnion"
  | "booleanSubtract"
  | "booleanIntersect"
  | "booleanExclude"
  | "hide"
  | "show"
  | "lock"
  | "unlock"
  | "delete"
  | "export";

export type ContextMenuEntry =
  | { type: "separator" }
  | {
      type: "item";
      id: ContextMenuActionId;
      label: string;
      shortcut?: string;
      disabled?: boolean;
    };

export interface ContextMenuState {
  document: DesignDocument;
  /** Empty means the empty canvas / panel chrome (no node). */
  selectedIds: string[];
  canUndo: boolean;
  canRedo: boolean;
  modKey: "⌘" | "Ctrl";
}

type SectionId = "history" | "edit" | "boolean" | "arrange" | "transform" | "visibility" | "delete" | "export";

interface MenuContext {
  document: DesignDocument;
  selectedIds: string[];
  nodes: DesignNode[];
  selection: boolean;
  canUndo: boolean;
  canRedo: boolean;
  canBringForward: boolean;
  canSendBackward: boolean;
  canBoolean: boolean;
  allHidden: boolean;
  allLocked: boolean;
  hasGroup: boolean;
  modKey: "⌘" | "Ctrl";
}

type MenuItemDef = {
  id: ContextMenuActionId;
  section: SectionId;
  label: (ctx: MenuContext) => string;
  shortcut?: (ctx: MenuContext) => string | undefined;
  visible: (ctx: MenuContext) => boolean;
  disabled?: (ctx: MenuContext) => boolean;
};

const SECTION_ORDER: SectionId[] = [
  "history",
  "edit",
  "boolean",
  "arrange",
  "transform",
  "visibility",
  "delete",
  "export",
];

/**
 * Registry of context-menu rows. Other features add an entry here (and a
 * `ContextMenuActionId`) to show a new action for the matching target.
 */
const MENU_ITEMS: MenuItemDef[] = [
  {
    id: "undo",
    section: "history",
    label: () => COPY.undo,
    shortcut: (ctx) => modShortcut(ctx.modKey, "Z"),
    visible: () => true,
    disabled: (ctx) => !ctx.canUndo,
  },
  {
    id: "redo",
    section: "history",
    label: () => COPY.redo,
    shortcut: (ctx) => modShortcut(ctx.modKey, "Z", true),
    visible: () => true,
    disabled: (ctx) => !ctx.canRedo,
  },
  {
    id: "duplicate",
    section: "edit",
    label: () => COPY.duplicate,
    shortcut: (ctx) => modShortcut(ctx.modKey, "D"),
    visible: (ctx) => ctx.selection,
  },
  {
    id: "group",
    section: "edit",
    label: () => COPY.group,
    shortcut: (ctx) => modShortcut(ctx.modKey, "G"),
    visible: (ctx) => ctx.selection,
  },
  {
    id: "ungroup",
    section: "edit",
    label: () => COPY.ungroup,
    shortcut: (ctx) => modShortcut(ctx.modKey, "G", true),
    visible: (ctx) => ctx.hasGroup,
  },
  {
    id: "booleanUnion",
    section: "boolean",
    label: () => COPY.booleanUnion,
    visible: (ctx) => ctx.canBoolean,
  },
  {
    id: "booleanSubtract",
    section: "boolean",
    label: () => COPY.booleanSubtract,
    visible: (ctx) => ctx.canBoolean,
  },
  {
    id: "booleanIntersect",
    section: "boolean",
    label: () => COPY.booleanIntersect,
    visible: (ctx) => ctx.canBoolean,
  },
  {
    id: "booleanExclude",
    section: "boolean",
    label: () => COPY.booleanExclude,
    visible: (ctx) => ctx.canBoolean,
  },
  {
    id: "bringForward",
    section: "arrange",
    label: () => COPY.bringForward,
    visible: (ctx) => ctx.selection,
    disabled: (ctx) => !ctx.canBringForward,
  },
  {
    id: "sendBackward",
    section: "arrange",
    label: () => COPY.sendBackward,
    visible: (ctx) => ctx.selection,
    disabled: (ctx) => !ctx.canSendBackward,
  },
  {
    id: "flipHorizontal",
    section: "transform",
    label: () => COPY.flipHorizontal,
    visible: (ctx) => ctx.selection,
  },
  {
    id: "flipVertical",
    section: "transform",
    label: () => COPY.flipVertical,
    visible: (ctx) => ctx.selection,
  },
  {
    id: "vectorize",
    section: "transform",
    label: () => COPY.vectorize,
    visible: (ctx) => ctx.nodes.length === 1 && ctx.nodes[0].type === "image",
  },
  {
    id: "hide",
    section: "visibility",
    label: () => COPY.hide,
    visible: (ctx) => ctx.selection && !ctx.allHidden,
  },
  {
    id: "show",
    section: "visibility",
    label: () => COPY.show,
    visible: (ctx) => ctx.selection && ctx.allHidden,
  },
  {
    id: "lock",
    section: "visibility",
    label: () => COPY.lock,
    visible: (ctx) => ctx.selection && !ctx.allLocked,
  },
  {
    id: "unlock",
    section: "visibility",
    label: () => COPY.unlock,
    visible: (ctx) => ctx.selection && ctx.allLocked,
  },
  {
    id: "delete",
    section: "delete",
    label: () => COPY.delete,
    shortcut: () => "Del",
    visible: (ctx) => ctx.selection,
  },
  {
    id: "export",
    section: "export",
    label: (ctx) => (ctx.selection ? COPY.exportSelection : COPY.exportFrame),
    visible: () => true,
  },
];

export function platformModKey(): "⌘" | "Ctrl" {
  if (typeof navigator === "undefined") return "Ctrl";
  return /Mac|iPhone|iPad|iPod/.test(navigator.platform) ? "⌘" : "Ctrl";
}

export function modShortcut(modKey: "⌘" | "Ctrl", key: string, shift = false): string {
  if (modKey === "⌘") return `⌘${shift ? "⇧" : ""}${key}`;
  return shift ? `${modKey}+Shift+${key}` : `${modKey}+${key}`;
}

export function contextMenuItems(state: ContextMenuState): ContextMenuEntry[] {
  const ctx = resolveMenuContext(state);
  const grouped = new Map<SectionId, ContextMenuEntry[]>();
  for (const def of MENU_ITEMS) {
    if (!def.visible(ctx)) continue;
    const list = grouped.get(def.section) ?? [];
    list.push({
      type: "item",
      id: def.id,
      label: def.label(ctx),
      shortcut: def.shortcut?.(ctx),
      disabled: def.disabled?.(ctx) ?? false,
    });
    grouped.set(def.section, list);
  }
  const out: ContextMenuEntry[] = [];
  for (const section of SECTION_ORDER) {
    const list = grouped.get(section);
    if (!list?.length) continue;
    if (out.length) out.push({ type: "separator" });
    out.push(...list);
  }
  return out;
}

function resolveMenuContext(state: ContextMenuState): MenuContext {
  const nodes = state.selectedIds.flatMap((id) => {
    const node = findNode(state.document, id);
    return node ? [node] : [];
  });
  const locations = nodes.flatMap((node) => {
    const location = findNodeLocation(state.document, node.id);
    return location ? [location] : [];
  });
  const idSet = new Set(nodes.map((node) => node.id));
  const canBringForward = locations.some((location) => {
    const list = siblingList(location.parent);
    return location.index < list.length - 1 && !idSet.has(list[location.index + 1].id);
  });
  const canSendBackward = locations.some((location) => {
    const list = siblingList(location.parent);
    return location.index > 0 && !idSet.has(list[location.index - 1].id);
  });
  const sameParent =
    locations.length >= 2 && locations.every((location) => location.parent === locations[0].parent);
  const canBoolean = sameParent && nodes.every((node) => node.type !== "image" && node.type !== "text");
  return {
    document: state.document,
    selectedIds: state.selectedIds,
    nodes,
    selection: nodes.length > 0,
    canUndo: state.canUndo,
    canRedo: state.canRedo,
    canBringForward,
    canSendBackward,
    canBoolean,
    allHidden: nodes.length > 0 && nodes.every((node) => !node.visible),
    allLocked: nodes.length > 0 && nodes.every((node) => node.locked),
    hasGroup: nodes.some((node) => node.type === "group"),
    modKey: state.modKey,
  };
}

function siblingList(parent: { children: DesignNode[] } | DesignNode[]): DesignNode[] {
  return Array.isArray(parent) ? parent : parent.children;
}
