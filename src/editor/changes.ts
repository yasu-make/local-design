import type { DesignDocument, DesignNode } from "../core/types";

export interface Change {
  id: string;
  frameId: string;
  name: string;
  kind: "Added" | "Updated" | "Removed";
}

function index(doc: DesignDocument) {
  const entries = new Map<string, { name: string; frameId: string; value: string; src?: string }>();
  function visit(nodes: DesignNode[], parent: string, frameId: string) {
    for (const node of nodes) {
      const value = JSON.stringify([parent, { ...node, children: undefined, src: undefined }]);
      entries.set(node.id, { name: node.name, frameId, value, src: node.type === "image" ? node.src : undefined });
      if (node.type === "group") visit(node.children, node.id, frameId);
    }
  }
  for (const page of doc.pages) for (const frame of page.frames) visit(frame.children, frame.id, frame.id);
  return entries;
}

export function changedLayers(before: DesignDocument, after: DesignDocument): Change[] {
  const previous = index(before);
  const current = index(after);
  const changes: Change[] = [];
  for (const [id, { name, frameId, value, src }] of current) {
    const old = previous.get(id);
    if (old?.value !== value || old.src !== src) changes.push({ id, name, frameId, kind: old ? "Updated" : "Added" });
  }
  for (const [id, { name, frameId }] of previous) {
    if (!current.has(id)) changes.push({ id, name, frameId, kind: "Removed" });
  }
  return changes;
}
