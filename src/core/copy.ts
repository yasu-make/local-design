import type { DesignNode } from "./types.js";

/** Design data is a JSON tree. Copy mutable containers without serializing large image strings. */
export function copyDesignData<T>(value: T): T {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(copyDesignData) as T;
  const copy = { ...value };
  for (const key of Object.keys(copy) as (keyof T)[]) {
    if (typeof copy[key] === "object") copy[key] = copyDesignData(copy[key]);
  }
  return copy;
}

/** For tree traversals that supply their own children. */
export function copyNodeFields(node: DesignNode): DesignNode {
  return copyDesignData(node.type === "group" ? { ...node, children: [] } : node);
}
