import type { DesignNode } from "./types.js";

/** clip or mask: the first child shapes the rest and is not painted itself. */
export function firstChildIsMask(node: DesignNode): boolean {
  return node.type === "group" && Boolean(node.clip || node.mask) && node.children.length > 0;
}
