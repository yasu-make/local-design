import type { DesignNode, DesignWarning, ReturnMode } from "./types.js";

/** Edit response entry: where the node is and its measured size (text = glyph ink box). */
export interface NodeIdRef {
  id: string;
  parent: string;
  type: DesignNode["type"];
  x: number;
  y: number;
  width: number;
  height: number;
}

export function nodeRef(node: DesignNode, parent: string): NodeIdRef {
  return { id: node.id, parent, type: node.type, x: node.x, y: node.y, width: node.width, height: node.height };
}

export interface EditResult {
  ids: NodeIdRef[];
  warnings: DesignWarning[];
  nodes?: DesignNode[];
}

export function collectEditIds(nodes: DesignNode[], parent: string): NodeIdRef[] {
  const out: NodeIdRef[] = [];
  for (const node of nodes) {
    out.push(nodeRef(node, parent));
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
