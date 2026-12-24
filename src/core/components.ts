import { copyDesignData, copyNodeFields } from "./copy.js";
import { assertPatchKeys } from "./keys.js";
import { designNodeSchema } from "./schema.js";
import { patchedUse, syncStyle } from "./style.js";
import type { DesignDocument, DesignNode, GroupNode } from "./types.js";

/**
 * Components: a group with `component: true` is a master. A group with `instanceOf: <master id>`
 * is an instance; its children are regenerated from the master on every commit, so editing the
 * master updates every instance. Per-instance changes go in `overrides`, keyed by a master
 * descendant's id or name: { "hat": { fill: "#ff0000" }, "rect_ab12": { visible: false } }.
 * Instance children get ids `<instance id>~<master child id>` and are locked (edit the master
 * or the overrides instead).
 */

const INSTANCE_ID_SEP = "~";

function walkGroups(nodes: DesignNode[], visit: (group: GroupNode) => void): void {
  for (const node of nodes) {
    if (node.type !== "group") continue;
    visit(node);
    walkGroups(node.children, visit);
  }
}

function allGroups(doc: DesignDocument, visit: (group: GroupNode) => void): void {
  for (const page of doc.pages) for (const frame of page.frames) walkGroups(frame.children, visit);
}

function applyOverride(node: DesignNode, patch: Record<string, unknown>, where: string): DesignNode {
  const clean = Object.fromEntries(
    Object.entries(patch).filter(([key]) => key !== "id" && key !== "type" && key !== "children"),
  );
  try {
    assertPatchKeys(node.type, clean);
  } catch (error) {
    throw new Error(`${where}: ${error instanceof Error ? error.message : String(error)}`);
  }
  const next = { ...node, ...clean, use: patchedUse(node, clean) } as DesignNode;
  if (!next.use) delete next.use;
  // Override values are untyped in the schema; validate the result so export never sees bad values.
  const checked = designNodeSchema.safeParse(next);
  if (!checked.success) {
    const issue = checked.error.issues[0];
    throw new Error(`${where}: ${issue.path.join(".") || "(node)"}: ${issue.message}`);
  }
  return checked.data;
}

function instanceChildren(master: GroupNode, instance: GroupNode): DesignNode[] {
  const overrides = instance.overrides ?? {};
  const used = new Set<string>();
  const copy = (node: DesignNode): DesignNode => {
    const key = Object.hasOwn(overrides, node.id) ? node.id : Object.hasOwn(overrides, node.name) ? node.name : null;
    let next = copyNodeFields(node);
    if (key) {
      used.add(key);
      next = applyOverride(next, copyDesignData(overrides[key]), `overrides.${key} on instance ${instance.id}`);
    }
    next.id = `${instance.id}${INSTANCE_ID_SEP}${node.id}`;
    next.locked = true;
    if (next.type === "group" && node.type === "group") next.children = node.children.map(copy);
    return next;
  };
  const children = master.children.map(copy);
  const unknown = Object.keys(overrides).filter((key) => !used.has(key));
  if (unknown.length) {
    throw new Error(
      `Instance ${instance.id} overrides keys that match no id or name in component ${master.id}: ${unknown.join(", ")}`,
    );
  }
  return children;
}

/** Regenerate every instance from its master, in place. Masters are synced before use. */
export function syncInstances(doc: DesignDocument): DesignDocument {
  const masters = new Map<string, GroupNode>();
  let hasInstances = false;
  allGroups(doc, (group) => {
    if (group.component) masters.set(group.id, group);
    if (group.instanceOf) hasInstances = true;
  });
  if (!hasInstances) return doc;
  const done = new Set<string>();
  const syncTree = (nodes: DesignNode[], stack: string[]) => {
    walkGroups(nodes, (group) => {
      if (!group.instanceOf) return;
      if (group.component) throw new Error(`Group ${group.id} cannot be both a component and an instance`);
      const master = masters.get(group.instanceOf);
      if (!master) return; // master deleted: keep the last synced children
      syncMaster(master, stack);
      group.children = instanceChildren(master, group);
      group.width = master.width;
      group.height = master.height;
    });
  };
  const syncMaster = (master: GroupNode, stack: string[]) => {
    if (done.has(master.id)) return;
    if (stack.includes(master.id)) {
      throw new Error(`Component cycle: ${[...stack, master.id].join(" → ")}`);
    }
    syncTree(master.children, [...stack, master.id]);
    done.add(master.id);
  };
  for (const master of masters.values()) syncMaster(master, []);
  for (const page of doc.pages) for (const frame of page.frames) syncTree(frame.children, []);
  return doc;
}

/**
 * Resolve style tokens, then regenerate instances, in place. Masters resolve first, so instances
 * copy resolved values; the second pass resolves bindings that instance overrides add.
 * Run this wherever a document is committed or prepared for render/export.
 */
export function syncDocument(doc: DesignDocument): DesignDocument {
  return syncStyle(syncInstances(syncStyle(doc)));
}

/** Turn an instance back into a plain, editable group (children keep their current look). */
export function detachInstanceNode(group: GroupNode): GroupNode {
  const unlock = (node: DesignNode): DesignNode =>
    node.type === "group" ? { ...node, locked: false, children: node.children.map(unlock) } : { ...node, locked: false };
  const { instanceOf: _instanceOf, overrides: _overrides, ...rest } = group;
  return { ...rest, children: group.children.map(unlock) };
}
