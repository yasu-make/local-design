import { DEFAULTS } from "../constants.js";
import { createId } from "./ids.js";
import type {
  AddNodeInput,
  DesignDocument,
  DesignNode,
  Frame,
  GroupNode,
  Page,
} from "./types.js";

export function createEmptyDocument(name = "無題"): DesignDocument {
  return {
    version: DEFAULTS.documentVersion,
    name,
    revision: 0,
    pages: [createPage()],
  };
}

export function createPage(name = DEFAULTS.pageName): Page {
  return {
    id: createId("page"),
    name,
    frames: [createFrame()],
  };
}

export function createFrame(name = DEFAULTS.frameName): Frame {
  return {
    id: createId("frame"),
    name,
    x: 0,
    y: 0,
    width: DEFAULTS.frameWidth,
    height: DEFAULTS.frameHeight,
    fill: DEFAULTS.frameFill,
    children: [],
  };
}

export function cloneDocument(doc: DesignDocument): DesignDocument {
  return structuredClone(doc);
}

export function bumpRevision(doc: DesignDocument): DesignDocument {
  return { ...doc, revision: doc.revision + 1 };
}

export function firstFrame(doc: DesignDocument): Frame {
  const frame = doc.pages[0]?.frames[0];
  if (!frame) {
    throw new Error("Document has no frames");
  }
  return frame;
}

export function listFrames(doc: DesignDocument): Array<{ pageId: string; frame: Frame }> {
  return doc.pages.flatMap((page) => page.frames.map((frame) => ({ pageId: page.id, frame })));
}

export function findFrame(doc: DesignDocument, frameId: string): Frame | undefined {
  for (const page of doc.pages) {
    const frame = page.frames.find((item) => item.id === frameId);
    if (frame) return frame;
  }
  return undefined;
}

export function requireFrame(doc: DesignDocument, frameId?: string): Frame {
  if (!frameId) return firstFrame(doc);
  const frame = findFrame(doc, frameId);
  if (!frame) throw new Error(`Frame not found: ${frameId}`);
  return frame;
}

type NodeLocation = {
  node: DesignNode;
  parent: DesignNode[] | Frame;
  index: number;
  ancestors: DesignNode[];
};

export function findNodeLocation(doc: DesignDocument, nodeId: string): NodeLocation | undefined {
  for (const page of doc.pages) {
    for (const frame of page.frames) {
      const found = findInList(frame.children, nodeId, frame, []);
      if (found) return found;
    }
  }
  return undefined;
}

function findInList(
  nodes: DesignNode[],
  nodeId: string,
  parent: DesignNode[] | Frame,
  ancestors: DesignNode[],
): NodeLocation | undefined {
  for (let index = 0; index < nodes.length; index += 1) {
    const node = nodes[index];
    if (node.id === nodeId) {
      return { node, parent, index, ancestors };
    }
    if (node.type === "group") {
      const found = findInList(node.children, nodeId, node, [...ancestors, node]);
      if (found) return found;
    }
  }
  return undefined;
}

export function findNode(doc: DesignDocument, nodeId: string): DesignNode | undefined {
  return findNodeLocation(doc, nodeId)?.node;
}

export function requireNode(doc: DesignDocument, nodeId: string): DesignNode {
  const node = findNode(doc, nodeId);
  if (!node) throw new Error(`Node not found: ${nodeId}`);
  return node;
}

export function listNodes(doc: DesignDocument, frameId?: string): DesignNode[] {
  const frames = frameId ? [requireFrame(doc, frameId)] : listFrames(doc).map((item) => item.frame);
  const collected: DesignNode[] = [];
  const walk = (nodes: DesignNode[]) => {
    for (const node of nodes) {
      collected.push(node);
      if (node.type === "group") walk(node.children);
    }
  };
  for (const frame of frames) walk(frame.children);
  return collected;
}

export function flattenNodes(nodes: DesignNode[]): DesignNode[] {
  const collected: DesignNode[] = [];
  const walk = (list: DesignNode[]) => {
    for (const node of list) {
      collected.push(node);
      if (node.type === "group") walk(node.children);
    }
  };
  walk(nodes);
  return collected;
}

function childrenOf(parent: DesignNode[] | Frame): DesignNode[] {
  return Array.isArray(parent) ? parent : parent.children;
}

export function createNodeFromInput(input: AddNodeInput): DesignNode {
  const id = createId(input.type);
  const name = input.name ?? defaultName(input.type);
  const base = {
    id,
    name,
    x: input.x ?? 40,
    y: input.y ?? 40,
    width: input.width ?? 120,
    height: input.height ?? 80,
    rotation: input.rotation ?? DEFAULTS.rotation,
    opacity: input.opacity ?? DEFAULTS.opacity,
    visible: input.visible ?? true,
    locked: input.locked ?? false,
  };

  switch (input.type) {
    case "rect":
      return {
        ...base,
        type: "rect",
        fill: input.fill === undefined ? DEFAULTS.fill : input.fill,
        stroke: input.stroke === undefined ? null : input.stroke,
        strokeWidth: input.strokeWidth ?? DEFAULTS.strokeWidth,
        cornerRadius: input.cornerRadius ?? DEFAULTS.cornerRadius,
      };
    case "ellipse":
      return {
        ...base,
        type: "ellipse",
        fill: input.fill === undefined ? DEFAULTS.fill : input.fill,
        stroke: input.stroke === undefined ? null : input.stroke,
        strokeWidth: input.strokeWidth ?? DEFAULTS.strokeWidth,
      };
    case "line":
      return {
        ...base,
        height: input.height ?? 0,
        type: "line",
        fill: null,
        stroke: input.stroke === undefined ? DEFAULTS.stroke : input.stroke,
        strokeWidth: input.strokeWidth ?? 2,
      };
    case "path":
      return {
        ...base,
        type: "path",
        d: input.d ?? `M 0 0 L ${base.width} ${base.height}`,
        fill: input.fill === undefined ? null : input.fill,
        stroke: input.stroke === undefined ? DEFAULTS.stroke : input.stroke,
        strokeWidth: input.strokeWidth ?? 2,
      };
    case "text":
      return {
        ...base,
        width: input.width ?? 160,
        height: input.height ?? 24,
        type: "text",
        content: input.content ?? DEFAULTS.textContent,
        fontFamily: input.fontFamily ?? DEFAULTS.fontFamily,
        fontSize: input.fontSize ?? DEFAULTS.fontSize,
        fontWeight: input.fontWeight ?? DEFAULTS.fontWeight,
        fill: input.fill === undefined ? DEFAULTS.textFill : input.fill,
        stroke: input.stroke === undefined ? null : input.stroke,
        strokeWidth: input.strokeWidth ?? 0,
      };
    case "image":
      return {
        ...base,
        type: "image",
        src: input.src ?? "",
        fill: null,
        stroke: input.stroke === undefined ? null : input.stroke,
        strokeWidth: input.strokeWidth ?? 0,
      };
    case "group":
      return {
        ...base,
        type: "group",
        fill: null,
        stroke: null,
        strokeWidth: 0,
        children: (input.children ?? []).map((child) => createNodeFromInput(child)),
      };
    default: {
      const exhaustive: never = input.type;
      throw new Error(`Unsupported node type: ${String(exhaustive)}`);
    }
  }
}

function defaultName(type: AddNodeInput["type"]): string {
  switch (type) {
    case "rect":
      return "矩形";
    case "ellipse":
      return "楕円";
    case "line":
      return "線";
    case "path":
      return "パス";
    case "text":
      return "テキスト";
    case "image":
      return "画像";
    case "group":
      return "グループ";
    default:
      return "ノード";
  }
}

function resolveParentList(doc: DesignDocument, parentId?: string): DesignNode[] {
  if (!parentId) return firstFrame(doc).children;
  const frame = findFrame(doc, parentId);
  if (frame) return frame.children;
  const node = requireNode(doc, parentId);
  if (node.type !== "group") {
    throw new Error(`Parent is not a group or frame: ${parentId}`);
  }
  return node.children;
}

export function addNodes(
  doc: DesignDocument,
  inputs: AddNodeInput[],
  parentId?: string,
): { document: DesignDocument; nodes: DesignNode[] } {
  const next = cloneDocument(doc);
  const parent = resolveParentList(next, parentId);
  const nodes = inputs.map((input) => createNodeFromInput(input));
  parent.push(...nodes);
  return { document: bumpRevision(next), nodes };
}

export function updateNodes(
  doc: DesignDocument,
  patches: Array<{ id: string; patch: Record<string, unknown> }>,
): DesignDocument {
  const next = cloneDocument(doc);
  for (const { id, patch } of patches) {
    const location = findNodeLocation(next, id);
    if (!location) throw new Error(`Node not found: ${id}`);
    const updated = applyPatch(location.node, patch);
    childrenOf(location.parent)[location.index] = updated;
  }
  return bumpRevision(next);
}

function applyPatch(node: DesignNode, patch: Record<string, unknown>): DesignNode {
  const forbidden = new Set(["id", "type", "children"]);
  const next = { ...node } as DesignNode & Record<string, unknown>;
  for (const [key, value] of Object.entries(patch)) {
    if (forbidden.has(key)) continue;
    if (value !== undefined) next[key] = value;
  }
  return next as DesignNode;
}

export function deleteNodes(doc: DesignDocument, ids: string[]): DesignDocument {
  const next = cloneDocument(doc);
  const idSet = new Set(ids);
  const removeFrom = (nodes: DesignNode[]): DesignNode[] =>
    nodes
      .filter((node) => !idSet.has(node.id))
      .map((node) => (node.type === "group" ? { ...node, children: removeFrom(node.children) } : node));
  for (const page of next.pages) {
    for (const frame of page.frames) {
      frame.children = removeFrom(frame.children);
    }
  }
  return bumpRevision(next);
}

export function reorderNode(doc: DesignDocument, nodeId: string, direction: "up" | "down"): DesignDocument {
  const next = cloneDocument(doc);
  const location = findNodeLocation(next, nodeId);
  if (!location) throw new Error(`Node not found: ${nodeId}`);
  const list = childrenOf(location.parent);
  const target = direction === "up" ? location.index + 1 : location.index - 1;
  if (target < 0 || target >= list.length) return doc;
  const [item] = list.splice(location.index, 1);
  list.splice(target, 0, item);
  return bumpRevision(next);
}

export function groupNodes(doc: DesignDocument, ids: string[]): { document: DesignDocument; group: GroupNode } {
  if (ids.length < 1) throw new Error("Select at least one node to group");
  const next = cloneDocument(doc);
  const locations = ids.map((id) => {
    const location = findNodeLocation(next, id);
    if (!location) throw new Error(`Node not found: ${id}`);
    return location;
  });
  const parent = locations[0].parent;
  if (locations.some((location) => location.parent !== parent)) {
    throw new Error("Grouped nodes must share the same parent");
  }
  const list = childrenOf(parent);
  const selected = locations
    .slice()
    .sort((a, b) => a.index - b.index)
    .map((location) => location.node);
  const minX = Math.min(...selected.map((node) => node.x));
  const minY = Math.min(...selected.map((node) => node.y));
  const maxX = Math.max(...selected.map((node) => node.x + node.width));
  const maxY = Math.max(...selected.map((node) => node.y + node.height));
  const children = selected.map((node) => ({ ...node, x: node.x - minX, y: node.y - minY }));
  const group: GroupNode = {
    id: createId("group"),
    name: "グループ",
    type: "group",
    x: minX,
    y: minY,
    width: Math.max(1, maxX - minX),
    height: Math.max(1, maxY - minY),
    rotation: 0,
    opacity: 1,
    visible: true,
    locked: false,
    fill: null,
    stroke: null,
    strokeWidth: 0,
    children,
  };
  const idSet = new Set(ids);
  const insertAt = Math.min(...locations.map((location) => location.index));
  const remaining = list.filter((node) => !idSet.has(node.id));
  remaining.splice(insertAt, 0, group);
  if (Array.isArray(parent)) {
    parent.splice(0, parent.length, ...remaining);
  } else {
    parent.children = remaining;
  }
  return { document: bumpRevision(next), group };
}

export function ungroupNode(doc: DesignDocument, groupId: string): DesignDocument {
  const next = cloneDocument(doc);
  const location = findNodeLocation(next, groupId);
  if (!location) throw new Error(`Node not found: ${groupId}`);
  if (location.node.type !== "group") throw new Error(`Node is not a group: ${groupId}`);
  const group = location.node;
  const restored = group.children.map((child) => ({
    ...child,
    x: child.x + group.x,
    y: child.y + group.y,
  }));
  const list = childrenOf(location.parent);
  list.splice(location.index, 1, ...restored);
  return bumpRevision(next);
}

export function setNodeHidden(doc: DesignDocument, nodeId: string, hidden: boolean): DesignDocument {
  return updateNodes(doc, [{ id: nodeId, patch: { visible: !hidden } }]);
}

export function setNodeLocked(doc: DesignDocument, nodeId: string, locked: boolean): DesignDocument {
  return updateNodes(doc, [{ id: nodeId, patch: { locked } }]);
}

export function renameNode(doc: DesignDocument, nodeId: string, name: string): DesignDocument {
  return updateNodes(doc, [{ id: nodeId, patch: { name } }]);
}
