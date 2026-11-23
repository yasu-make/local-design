import type { DesignNode, DesignWarning, ReturnMode } from "./types.js";

export interface NodeIdRef {
  id: string;
  parent: string;
}

export interface EditResult {
  ids: NodeIdRef[];
  warnings: DesignWarning[];
  nodes?: DesignNode[];
}

export function collectEditIds(nodes: DesignNode[], parent: string): NodeIdRef[] {
  const out: NodeIdRef[] = [];
  for (const node of nodes) {
    out.push({ id: node.id, parent });
    if (node.type === "group") out.push(...collectEditIds(node.children, node.id));
  }
  return out;
}

export function summarizeEdit(
  nodes: DesignNode[],
  parent: string,
  warnings: DesignWarning[],
  returnMode: ReturnMode = "ids",
): EditResult {
  const ids = collectEditIds(nodes, parent);
  if (returnMode === "full") return { ids, warnings, nodes };
  return { ids, warnings };
}

export function parentIdOf(parent: { id: string } | DesignNode[]): string {
  if (parent && typeof parent === "object" && "id" in parent && typeof parent.id === "string") {
    return parent.id;
  }
  throw new Error("Cannot resolve parent id");
}
