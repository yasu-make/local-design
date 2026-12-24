import { DEFAULTS } from "../constants.js";
import { pathDBounds, pathNodeFromBoolean } from "./boolean.js";
import { assertPathD } from "./path-shape.js";
import { createId } from "./ids.js";
import { copyDesignData, copyNodeFields } from "./copy.js";
import { designNodeSchema, DocumentValidationError, parseDocument } from "./schema.js";
import { assertAddNodeKeys, assertFramePatchKeys, assertPatchKeys } from "./keys.js";
import {
  ancestorMatrix,
  apply,
  applyLinear,
  bakeGroupIntoChild,
  drawnBoxInParent,
  invert,
  nodeFrameMatrix,
  nodeLocalMatrix,
  nodePivot,
} from "./transform.js";
import type {
  AddNodeInput,
  BooleanOp,
  CreateDocumentOptions,
  DesignDocument,
  DesignNode,
  Effect,
  Frame,
  FrameInput,
  GroupNode,
  Page,
  Paint,
  PathNode,
  ReorderAction,
  ShapeSpec,
  StylePatch,
  TextMetrics,
  TextNode,
} from "./types.js";
import { currentTextMetrics, metricsKeyFitsNode, textBoxSize, textMetricsKey, wrapsText } from "./text-layout.js";
import { shapePathD } from "./shapes.js";
import { detachInstanceNode, syncDocument } from "./components.js";
import { applyStylePatch, cleanUse, patchedUse, resolveStyle } from "./style.js";

/**
 * width/height of a text node follow its ink box (measured, or estimated until resvg measures it); with a
 * fixed width, the height follows the wrapped lines.
 */
function withEstimatedTextSize(node: TextNode): TextNode {
  const sized = wrapsText(node) ? { ...node, width: round2(Math.max(1, node.width)) } : node;
  return { ...sized, ...textBoxSize(sized) };
}

export interface MeasuredText {
  metrics?: TextNode["metrics"];
  width: number;
  height: number;
}

/**
 * Apply text sizes measured by the server. Skips nodes edited since (their layout key moved on).
 * Returns the same document when nothing applies.
 */
export function applyMeasuredText(doc: DesignDocument, measured: Record<string, MeasuredText>): DesignDocument {
  if (!Object.keys(measured).length) return doc;
  const next = cloneDocument(doc);
  let changed = false;
  for (const { frame } of listFrames(next)) {
    for (const node of flattenNodes(frame.children)) {
      if (node.type !== "text" || !Object.hasOwn(measured, node.id)) continue;
      const hit = measured[node.id];
      if (!hit.metrics || !metricsKeyFitsNode(hit.metrics.key, node)) continue;
      if (node.metrics?.key === hit.metrics.key && node.width === hit.width && node.height === hit.height) continue;
      node.metrics = copyDesignData(hit.metrics);
      node.width = hit.width;
      node.height = hit.height;
      changed = true;
    }
  }
  return changed ? next : doc;
}

function commitValid(doc: DesignDocument): DesignDocument {
  return parseDocument(syncDocument(doc));
}

/**
 * Merge style tokens (null deletes) and re-resolve every bound node.
 * `changed` lists nodes whose values moved, including instance children.
 */
export function setStyle(doc: DesignDocument, patch: StylePatch): { document: DesignDocument; changed: string[] } {
  const next = bumpRevision(cloneDocument(doc));
  applyStylePatch(next, patch);
  // Instance children carry their master's bindings, so they are resolved (and listed) here too.
  const changed = resolveStyle(next);
  return { document: commitValid(next), changed };
}

/** Instance → plain group with unlocked children. */
export function detachInstance(doc: DesignDocument, id: string): DesignDocument {
  const next = cloneDocument(doc);
  const location = findNodeLocation(next, id);
  if (!location) throw new Error(`Node not found: ${id}`);
  if (location.node.type !== "group" || !location.node.instanceOf) throw new Error(`Node is not an instance: ${id}`);
  childrenOf(location.parent)[location.index] = detachInstanceNode(location.node);
  return commitValid(bumpRevision(next));
}

export function createEmptyDocument(
  nameOrOptions: string | CreateDocumentOptions = DEFAULTS.untitled,
): DesignDocument {
  const options: CreateDocumentOptions =
    typeof nameOrOptions === "string" || nameOrOptions === undefined
      ? { name: nameOrOptions ?? DEFAULTS.untitled }
      : nameOrOptions;
  return {
    version: DEFAULTS.documentVersion,
    name: options.name ?? DEFAULTS.untitled,
    revision: 0,
    pages: [createPage(DEFAULTS.pageName, options.frame)],
  };
}

function createPage(name: string = DEFAULTS.pageName, frame: FrameInput | false = {}): Page {
  return {
    id: createId("page"),
    name,
    frames: frame === false ? [] : [createFrame(frame)],
  };
}

function createFrame(nameOrInput: string | FrameInput = DEFAULTS.frameName): Frame {
  const input: FrameInput = typeof nameOrInput === "string" ? { name: nameOrInput } : nameOrInput;
  return {
    id: createId("frame"),
    name: input.name ?? DEFAULTS.frameName,
    x: input.x ?? 0,
    y: input.y ?? 0,
    width: input.width ?? DEFAULTS.frameWidth,
    height: input.height ?? DEFAULTS.frameHeight,
    fill: input.fill === undefined ? DEFAULTS.frameFill : input.fill,
    children: [],
    ...(input.adjust ? { adjust: input.adjust } : {}),
    ...(input.vignette ? { vignette: input.vignette } : {}),
  };
}

export function cloneDocument(doc: DesignDocument): DesignDocument {
  return copyDesignData(doc);
}

function bumpRevision(doc: DesignDocument): DesignDocument {
  if (!Number.isSafeInteger(doc.revision + 1)) throw new DocumentValidationError(["revision: out of range"]);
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

function requireNode(doc: DesignDocument, nodeId: string): DesignNode {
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

function normalizeBox(x: number, y: number, width: number, height: number) {
  let nextX = x;
  let nextY = y;
  let nextW = width;
  let nextH = height;
  if (nextW < 0) {
    nextX += nextW;
    nextW = Math.abs(nextW);
  }
  if (nextH < 0) {
    nextY += nextH;
    nextH = Math.abs(nextH);
  }
  return { x: nextX, y: nextY, width: nextW, height: nextH };
}

export function lineFromPoints(start: { x: number; y: number }, end: { x: number; y: number }) {
  const x = Math.min(start.x, end.x);
  const y = Math.min(start.y, end.y);
  const width = Math.max(1, Math.abs(end.x - start.x));
  const height = Math.max(0, Math.abs(end.y - start.y));
  return {
    x,
    y,
    width,
    height: height === 0 && width === 0 ? 1 : height,
    x1: start.x - x,
    y1: start.y - y,
    x2: end.x - x,
    y2: end.y - y,
  };
}

function appearanceFromInput(input: AddNodeInput) {
  return {
    rotation: input.rotation ?? DEFAULTS.node.rotation,
    scaleX: input.scaleX ?? DEFAULTS.node.scaleX,
    scaleY: input.scaleY ?? DEFAULTS.node.scaleY,
    opacity: input.opacity ?? DEFAULTS.node.opacity,
    visible: input.visible ?? DEFAULTS.node.visible,
    locked: input.locked ?? DEFAULTS.node.locked,
    strokeAlign: input.strokeAlign ?? DEFAULTS.node.strokeAlign,
    strokeLineJoin: input.strokeLineJoin ?? DEFAULTS.node.strokeLineJoin,
    strokeLineCap: input.strokeLineCap ?? DEFAULTS.node.strokeLineCap,
    effects: (input.effects ? structuredClone(input.effects) : []) as Effect[],
    pivotX: input.pivotX,
    pivotY: input.pivotY,
    seam: input.seam,
    role: input.role,
    blendMode: input.blendMode,
    adjust: input.adjust ?? undefined,
    use: cleanUse(input.use),
  };
}

function strokeFromInput(input: AddNodeInput): { stroke: Paint; strokeWidth: number } {
  return {
    stroke: input.stroke === undefined ? null : input.stroke,
    strokeWidth: input.strokeWidth ?? DEFAULTS.strokeWidth,
  };
}

function boxToOriginExtent(box: { minX: number; minY: number; maxX: number; maxY: number }): {
  width: number;
  height: number;
} {
  const minX = Math.min(0, box.minX);
  const minY = Math.min(0, box.minY);
  return {
    width: Math.max(1, box.maxX - minX),
    height: Math.max(1, box.maxY - minY),
  };
}

/** Size the group box from drawn content without shifting group x/y or child coordinates. */
function childrenExtent(children: DesignNode[], clip = false): { width: number; height: number } {
  if (children.length === 0) {
    return { width: DEFAULTS.nodeWidth, height: DEFAULTS.nodeHeight };
  }
  if (clip) {
    const box = drawnBoxInParent(children[0]);
    if (!box) return { width: DEFAULTS.nodeWidth, height: DEFAULTS.nodeHeight };
    return boxToOriginExtent(box);
  }
  let minX = 0;
  let minY = 0;
  let maxX = 0;
  let maxY = 0;
  let any = false;
  for (const child of children) {
    const box = drawnBoxInParent(child);
    if (!box) continue;
    if (!any) {
      minX = Math.min(0, box.minX);
      minY = Math.min(0, box.minY);
      maxX = box.maxX;
      maxY = box.maxY;
      any = true;
      continue;
    }
    minX = Math.min(minX, 0, box.minX);
    minY = Math.min(minY, 0, box.minY);
    maxX = Math.max(maxX, box.maxX);
    maxY = Math.max(maxY, box.maxY);
  }
  if (!any) return { width: DEFAULTS.nodeWidth, height: DEFAULTS.nodeHeight };
  return { width: Math.max(1, maxX - minX), height: Math.max(1, maxY - minY) };
}

function lineContentExtent(x1: number, y1: number, x2: number, y2: number): { width: number; height: number } {
  return {
    width: Math.max(1, Math.abs(x2 - x1)),
    height: Math.max(1, Math.abs(y2 - y1)),
  };
}

export function createNodeFromInput(input: AddNodeInput): DesignNode {
  assertAddNodeKeys(input as unknown as Record<string, unknown>);
  const id = createId(input.type);
  const name = input.name ?? defaultName(input.type);
  const x = input.x ?? DEFAULTS.nodeX;
  const y = input.y ?? DEFAULTS.nodeY;
  const appearance = appearanceFromInput(input);

  switch (input.type) {
    case "rect": {
      const box = normalizeBox(x, y, input.width ?? DEFAULTS.nodeWidth, input.height ?? DEFAULTS.nodeHeight);
      return {
        id,
        name,
        x: box.x,
        y: box.y,
        width: box.width,
        height: box.height,
        ...appearance,
        type: "rect",
        fill: input.fill === undefined ? DEFAULTS.fill : input.fill,
        ...strokeFromInput(input),
        cornerRadius: input.cornerRadius ?? DEFAULTS.cornerRadius,
      };
    }
    case "ellipse": {
      const box = normalizeBox(x, y, input.width ?? DEFAULTS.nodeWidth, input.height ?? DEFAULTS.nodeHeight);
      return {
        id,
        name,
        x: box.x,
        y: box.y,
        width: box.width,
        height: box.height,
        ...appearance,
        type: "ellipse",
        fill: input.fill === undefined ? DEFAULTS.fill : input.fill,
        ...strokeFromInput(input),
      };
    }
    case "line": {
      const x1 = input.x1 ?? 0;
      const y1 = input.y1 ?? 0;
      const x2 = input.x2 ?? (input.width ?? DEFAULTS.nodeWidth);
      const y2 = input.y2 ?? (input.height ?? DEFAULTS.nodeHeight);
      const extent = lineContentExtent(x1, y1, x2, y2);
      const box = normalizeBox(x, y, input.width ?? extent.width, input.height ?? extent.height);
      return {
        id,
        name,
        x: box.x,
        y: box.y,
        width: box.width,
        height: box.height,
        ...appearance,
        type: "line",
        fill: null,
        ...strokeFromInput(input),
        x1,
        y1,
        x2,
        y2,
      };
    }
    case "path": {
      const fallbackW = input.width ?? DEFAULTS.nodeWidth;
      const fallbackH = input.height ?? DEFAULTS.nodeHeight;
      if (input.shape && !input.d) {
        return {
          id,
          name: input.name ?? input.shape.kind,
          x,
          y,
          width: fallbackW,
          height: fallbackH,
          ...appearance,
          type: "path",
          d: shapePathD(input.shape, fallbackW, fallbackH),
          shape: structuredClone(input.shape),
          widthProfile: input.widthProfile,
          fill: input.fill === undefined ? null : input.fill,
          ...strokeFromInput(input),
        };
      }
      const d = input.d ?? `M 0 0 L ${fallbackW} ${fallbackH}`;
      assertPathD(d);
      let width = input.width;
      let height = input.height;
      if (input.d && (width === undefined || height === undefined)) {
        const bounds = pathDBounds(d);
        if (bounds) {
          width = width ?? Math.max(1, bounds.width);
          height = height ?? Math.max(1, bounds.height);
        }
      }
      return {
        id,
        name,
        x,
        y,
        width: width ?? DEFAULTS.nodeWidth,
        height: height ?? DEFAULTS.nodeHeight,
        ...appearance,
        type: "path",
        d,
        widthProfile: input.widthProfile,
        fill: input.fill === undefined ? null : input.fill,
        ...strokeFromInput(input),
      };
    }
    case "text": {
      if (input.textPath) assertPathD(input.textPath.d);
      const text: TextNode = {
        id,
        name,
        x,
        y,
        width: 1,
        height: 1,
        ...appearance,
        type: "text",
        content: input.content ?? DEFAULTS.textContent,
        fontFamily: input.fontFamily ?? DEFAULTS.fontFamily,
        fontSize: input.fontSize ?? DEFAULTS.fontSize,
        fontWeight: input.fontWeight ?? DEFAULTS.fontWeight,
        textAlign: input.textAlign,
        letterSpacing: input.letterSpacing,
        lineHeight: input.lineHeight,
        textPath: input.textPath ?? undefined,
        fill: input.fill === undefined ? DEFAULTS.textFill : input.fill,
        ...strokeFromInput(input),
      };
      const sized = withEstimatedTextSize(text);
      if (input.textAutoResize === undefined) return sized;
      // Fixed width without a width wraps at the width the text has as auto-width (ops.ts measures it).
      return withEstimatedTextSize({ ...sized, textAutoResize: input.textAutoResize, width: input.width ?? sized.width });
    }
    case "image": {
      const src = input.src?.trim() ?? "";
      if (!src) {
        throw new Error("Image node requires a non-empty src (data URL or relative path)");
      }
      const box = normalizeBox(x, y, input.width ?? DEFAULTS.nodeWidth, input.height ?? DEFAULTS.nodeHeight);
      return {
        id,
        name,
        x: box.x,
        y: box.y,
        width: box.width,
        height: box.height,
        ...appearance,
        type: "image",
        src,
        fill: null,
        fit: input.fit,
        cornerRadius: input.cornerRadius,
        ...strokeFromInput(input),
      };
    }
    case "group": {
      const children = (input.children ?? []).map((child) => createNodeFromInput(child));
      let gw = input.width;
      let gh = input.height;
      if (gw === undefined || gh === undefined) {
        const extent = childrenExtent(children, Boolean(input.clip || input.mask));
        gw = gw ?? extent.width;
        gh = gh ?? extent.height;
      }
      return {
        id,
        name,
        x,
        y,
        width: gw,
        height: gh,
        ...appearance,
        type: "group",
        fill: null,
        stroke: null,
        strokeWidth: 0,
        outline: input.outline === undefined ? null : structuredClone(input.outline),
        clip: input.clip ?? false,
        mask: input.mask ?? undefined,
        component: input.component || undefined,
        instanceOf: input.instanceOf ?? undefined,
        overrides: input.overrides ?? undefined,
        children,
      };
    }
    default: {
      const exhaustive: never = input.type;
      throw new Error(`Unsupported node type: ${String(exhaustive)}`);
    }
  }
}

function defaultName(type: AddNodeInput["type"]): string {
  return DEFAULTS.nodeNames[type] ?? DEFAULTS.nodeNames.node;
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
  const document = commitValid(bumpRevision(next));
  // Committed copies include synced instance children.
  return { document, nodes: nodes.map((node) => findNode(document, node.id) ?? node) };
}

const TEXT_CORNERS = ["nw", "ne", "se", "sw"] as const;
export type TextCorner = (typeof TEXT_CORNERS)[number];
const TEXT_SIDES = ["e", "w"] as const;
export type TextSide = (typeof TEXT_SIDES)[number];

/** Text corners scale the font. */
export function isTextCorner(handle: string): handle is TextCorner {
  return (TEXT_CORNERS as readonly string[]).includes(handle);
}

/** Text sides set a fixed width the lines wrap to. The height follows the lines, so there are no n/s handles. */
export function isTextSide(handle: string): handle is TextSide {
  return (TEXT_SIDES as readonly string[]).includes(handle);
}

/**
 * Drag a text node's left or right side: the text becomes fixed-width and only the width changes (lines wrap
 * to it). The opposite side stays put, or the middle with `fromCenter`; the top stays put.
 * `dx` is the pointer delta in the node's local space (see frameDeltaToLocal).
 */
export function resizeTextWidth(doc: DesignDocument, id: string, side: TextSide, dx: number, fromCenter = false): DesignDocument {
  const node = findNode(doc, id);
  if (!node || node.type !== "text") throw new Error(`Text node not found: ${id}`);
  return commitNodeEdits(doc, new Map([[id, resizedText(node, side, dx, fromCenter)]]));
}

function resizedText(node: TextNode, side: TextSide, dx: number, fromCenter: boolean) {
  const sideX = side === "w" ? -1 : 1;
  const width = round2(Math.max(1, node.width + sideX * dx * (fromCenter ? 2 : 1)));
  // The height follows the new lines, which moves the rotation pivot.
  const next = withEstimatedTextSize({ ...node, textAutoResize: "fixed-width", width });
  const at = keepPoint(node, next, fromCenter ? 0.5 : sideX < 0 ? 1 : 0, 0);
  return { ...next, ...at };
}

/** x/y for `after` (same rotation and scale) that keep the box point (ax, ay), as fractions of the size, where `before` has it. */
function keepPoint(before: DesignNode, after: { width: number; height: number }, ax: number, ay: number): { x: number; y: number } {
  const fixed = apply(nodeLocalMatrix(before), ax * before.width, ay * before.height);
  const moved = apply(nodeLocalMatrix({ ...before, ...after, x: 0, y: 0 }), ax * after.width, ay * after.height);
  return { x: fixed.x - moved.x, y: fixed.y - moved.y };
}

/**
 * Drag a text node's corner: fontSize, letterSpacing, strokeWidth, pivot and a fixed width scale by one factor
 * (the drag projected on the box diagonal) and the opposite corner of the selection box stays put, or the middle
 * with `fromCenter`.
 * `dx`/`dy` are the pointer delta in the node's local space (see frameDeltaToLocal).
 */
export function scaleTextFromCorner(
  doc: DesignDocument,
  id: string,
  corner: TextCorner,
  dx: number,
  dy: number,
  fromCenter = false,
): DesignDocument {
  const node = findNode(doc, id);
  if (!node || node.type !== "text") throw new Error(`Text node not found: ${id}`);
  const next = scaledText(node, corner, dx, dy, fromCenter);
  return next === node ? doc : commitNodeEdits(doc, new Map([[id, next]]));
}

function scaledText(node: TextNode, corner: TextCorner, dx: number, dy: number, fromCenter: boolean) {
  const fx = corner.endsWith("e") ? 1 : 0;
  const fy = corner.startsWith("s") ? 1 : 0;
  const diagonal = { x: (2 * fx - 1) * node.width, y: (2 * fy - 1) * node.height };
  const length2 = diagonal.x ** 2 + diagonal.y ** 2;
  // A box with no size has no diagonal to scale along.
  if (length2 === 0) return node;
  const grow = fromCenter ? 2 : 1;
  const along = ((diagonal.x + dx * grow) * diagonal.x + (diagonal.y + dy * grow) * diagonal.y) / length2;
  const { min, max } = DEFAULTS.textFontSizeRange;
  const fontSize = round2(Math.min(max, Math.max(min, node.fontSize * along)));
  const factor = fontSize / node.fontSize;
  const patch: Record<string, unknown> = { fontSize, strokeWidth: round2(node.strokeWidth * factor) };
  if (node.letterSpacing !== undefined) patch.letterSpacing = round2(node.letterSpacing * factor);
  if (node.pivotX !== undefined) patch.pivotX = node.pivotX * factor;
  if (node.pivotY !== undefined) patch.pivotY = node.pivotY * factor;
  if (wrapsText(node)) patch.width = round2(node.width * factor);
  let scaled = applyPatch(node, patch) as TextNode;
  // Glyphs scale with the font, so measured metrics scaled by the same factor stand in until resvg measures again.
  const metrics = currentTextMetrics(node);
  if (metrics && !node.textPath) {
    scaled = withEstimatedTextSize({
      ...scaled,
      metrics: {
        ...metrics,
        key: textMetricsKey(scaled),
        box: metrics.box.map((value) => value * factor) as TextMetrics["box"],
        lineX: metrics.lineX.map((value) => value * factor),
        ...(metrics.runs
          ? { runs: metrics.runs.map((line) => line.map((run) => ({ ...run, x: run.x * factor }))) }
          : {}),
      },
    });
  }
  const [ax, ay] = fromCenter ? [0.5, 0.5] : [1 - fx, 1 - fy];
  return { ...scaled, ...keepPoint(node, scaled, ax, ay) };
}

/** Modifier keys on a resize drag: Shift keeps the ratio (corners), Alt keeps the center. */
export interface ResizeOptions {
  keepRatio?: boolean;
  fromCenter?: boolean;
}

/**
 * Drag a resize handle (nw, n, ne, e, se, s, sw, w): the handle's edges move by `dx`/`dy` (the pointer delta in
 * the node's local space, see frameDeltaToLocal), at least 1 wide and tall, and the opposite corner or edge stays
 * put in the parent, rotated or not. `fromCenter` grows both sides and keeps the middle; `keepRatio` scales a corner
 * drag evenly by the larger of the two changes.
 */
export function resizeFromHandle(
  doc: DesignDocument,
  id: string,
  handle: string,
  dx: number,
  dy: number,
  options: ResizeOptions = {},
): DesignDocument {
  const node = findNode(doc, id);
  if (!node) throw new Error(`Node not found: ${id}`);
  return commitNodeEdits(doc, new Map([[id, resizedNode(node, handle, dx, dy, options)]]));
}

export function resizedNode(
  node: DesignNode, handle: string, dx: number, dy: number,
  { keepRatio = false, fromCenter = false }: ResizeOptions = {},
): DesignNode {
  if (node.type === "text") {
    if (isTextCorner(handle)) return scaledText(node, handle, dx, dy, fromCenter);
    if (isTextSide(handle)) return resizedText(node, handle, dx, fromCenter);
    return node;
  }
  const sideX = handle.includes("w") ? -1 : handle.includes("e") ? 1 : 0;
  const sideY = handle.includes("n") ? -1 : handle.includes("s") ? 1 : 0;
  const grow = fromCenter ? 2 : 1;
  let width = Math.max(1, node.width + sideX * dx * grow);
  let height = Math.max(1, node.height + sideY * dy * grow);
  if (keepRatio && sideX && sideY && node.width > 0 && node.height > 0) {
    const factor = Math.max(width / node.width, height / node.height, 1 / node.width, 1 / node.height);
    width = node.width * factor;
    height = node.height * factor;
  }
  // The point that stays: the middle, the opposite side, or the middle along an axis the handle does not move.
  const ax = fromCenter || !sideX ? 0.5 : sideX < 0 ? 1 : 0;
  const ay = fromCenter || !sideY ? 0.5 : sideY < 0 ? 1 : 0;
  return applyPatch(node, { ...keepPoint(node, { width, height }, ax, ay), width, height });
}

export function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function updateNodes(
  doc: DesignDocument,
  patches: Array<{ id: string; patch: Record<string, unknown> }>,
): DesignDocument {
  const edits = new Map<string, DesignNode>();
  for (const { id, patch } of patches) {
    const node = edits.get(id) ?? findNode(doc, id);
    if (!node) throw new Error(`Node not found: ${id}`);
    edits.set(id, applyPatch(node, patch));
  }
  return commitNodeEdits(doc, edits);
}

/** Apply edits to an already validated document. Only bindings and instances can change unrelated nodes. */
export function commitNodeEdits(doc: DesignDocument, edits: ReadonlyMap<string, DesignNode>): DesignDocument {
  const next = bumpRevision(cloneDocument(doc));
  const pending = new Map(edits);
  let sync = !!next.style;
  function visit(nodes: DesignNode[]) {
    for (const [index, original] of nodes.entries()) {
      const edit = pending.get(original.id);
      let node = original;
      if (edit) {
        pending.delete(original.id);
        if (edit.id !== original.id || edit.type !== original.type) throw new Error("Cannot change node id or type");
        // Children belong to the copied tree, even when both a parent and a child are edited.
        const checked = designNodeSchema.safeParse(copyNodeFields(edit));
        if (!checked.success) {
          throw new DocumentValidationError(checked.error.issues.map(issue => `${node.id}.${issue.path.join(".")}: ${issue.message}`));
        }
        node = checked.data;
        if (node.type === "group" && original.type === "group") node.children = original.children;
        nodes[index] = node;
      }
      if (node.use || (node.type === "group" && node.instanceOf)) sync = true;
      if (node.type === "group") visit(node.children);
    }
  }
  for (const { frame } of listFrames(next)) visit(frame.children);
  if (pending.size) throw new Error(`Node not found: ${pending.keys().next().value}`);
  return sync ? commitValid(next) : next;
}

export function applyPatch(node: DesignNode, patch: Record<string, unknown>): DesignNode {
  if (Object.hasOwn(patch, "type")) {
    throw new Error(
      `Cannot change node type from "${node.type}" to "${String(patch.type)}". Delete the node and add a new one.`,
    );
  }
  if (Object.hasOwn(patch, "id")) {
    throw new Error("Cannot patch node id");
  }
  if (Object.hasOwn(patch, "children")) {
    throw new Error("Cannot patch children directly. Use add_nodes / delete_nodes / group_nodes.");
  }
  assertPatchKeys(node.type, patch);
  const next = { ...node } as DesignNode & Record<string, unknown>;
  for (const [key, value] of Object.entries(patch)) {
    if (value !== undefined) next[key] = value;
  }
  next.use = patchedUse(node, patch);
  if (!next.use) delete next.use;
  if (typeof patch.d === "string") {
    assertPathD(patch.d);
  }
  const widthPatched = Object.hasOwn(patch, "width");
  const heightPatched = Object.hasOwn(patch, "height");
  if (node.type === "path" && typeof patch.d === "string") {
    // Hand-written d replaces the parametric shape.
    delete next.shape;
  } else if (next.type === "path" && next.shape && (Object.hasOwn(patch, "shape") || widthPatched || heightPatched)) {
    next.d = shapePathD(next.shape as ShapeSpec, Number(next.width), Number(next.height));
  }
  if (node.type === "path" && typeof patch.d === "string" && (!widthPatched || !heightPatched)) {
    const bounds = pathDBounds(patch.d);
    if (bounds) {
      if (!widthPatched) next.width = Math.max(1, bounds.width);
      if (!heightPatched) next.height = Math.max(1, bounds.height);
    }
  }
  if (
    node.type === "line" &&
    (Object.hasOwn(patch, "x1") || Object.hasOwn(patch, "y1") || Object.hasOwn(patch, "x2") || Object.hasOwn(patch, "y2"))
  ) {
    const x1 = Number(next.x1);
    const y1 = Number(next.y1);
    const x2 = Number(next.x2);
    const y2 = Number(next.y2);
    const extent = lineContentExtent(x1, y1, x2, y2);
    if (!widthPatched) next.width = extent.width;
    if (!heightPatched) next.height = extent.height;
  }
  if (next.type === "text") {
    if (next.textPath) assertPathD(next.textPath.d);
    return withEstimatedTextSize(next as TextNode);
  }
  if (typeof next.width === "number" && typeof next.height === "number" && typeof next.x === "number" && typeof next.y === "number") {
    const box = normalizeBox(next.x, next.y, next.width, next.height);
    next.x = box.x;
    next.y = box.y;
    next.width = box.width;
    next.height = box.height;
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
  return commitValid(bumpRevision(next));
}

export function reorderNode(doc: DesignDocument, nodeId: string, direction: "up" | "down"): DesignDocument {
  return reorderNodes(doc, [nodeId], { to: direction === "up" ? "forward" : "backward" });
}

export function reorderNodes(doc: DesignDocument, ids: string[], action: ReorderAction): DesignDocument {
  if (ids.length < 1) throw new Error("Select at least one node to reorder");
  const next = cloneDocument(doc);
  const locations = ids.map((id) => {
    const location = findNodeLocation(next, id);
    if (!location) throw new Error(`Node not found: ${id}`);
    return location;
  });
  const parent = locations[0].parent;
  if (locations.some((location) => location.parent !== parent)) {
    throw new Error("Reordered nodes must share the same parent");
  }
  const list = childrenOf(parent);
  const idSet = new Set(ids);
  const moving = locations
    .slice()
    .sort((a, b) => a.index - b.index)
    .map((location) => location.node);

  if (action.to === "forward") {
    for (let i = moving.length - 1; i >= 0; i -= 1) {
      const idx = list.findIndex((node) => node.id === moving[i].id);
      if (idx >= 0 && idx < list.length - 1 && !idSet.has(list[idx + 1].id)) {
        const [item] = list.splice(idx, 1);
        list.splice(idx + 1, 0, item);
      }
    }
  } else if (action.to === "backward") {
    for (let i = 0; i < moving.length; i += 1) {
      const idx = list.findIndex((node) => node.id === moving[i].id);
      if (idx > 0 && !idSet.has(list[idx - 1].id)) {
        const [item] = list.splice(idx, 1);
        list.splice(idx - 1, 0, item);
      }
    }
  } else {
    const remaining = list.filter((node) => !idSet.has(node.id));
    let insertAt = remaining.length;
    if (action.to === "back") insertAt = 0;
    else if (action.to === "index") insertAt = action.index;
    insertAt = Math.max(0, Math.min(insertAt, remaining.length));
    remaining.splice(insertAt, 0, ...moving);
    list.splice(0, list.length, ...remaining);
  }

  return commitValid(bumpRevision(next));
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
  const spans = selected.map((node) => {
    const drawn = drawnBoxInParent(node);
    const minX = drawn ? Math.min(node.x, drawn.minX) : node.x;
    const minY = drawn ? Math.min(node.y, drawn.minY) : node.y;
    const maxX = drawn ? Math.max(node.x + node.width, drawn.maxX) : node.x + node.width;
    const maxY = drawn ? Math.max(node.y + node.height, drawn.maxY) : node.y + node.height;
    return { minX, minY, maxX, maxY };
  });
  const minX = Math.min(...spans.map((span) => span.minX));
  const minY = Math.min(...spans.map((span) => span.minY));
  const maxX = Math.max(...spans.map((span) => span.maxX));
  const maxY = Math.max(...spans.map((span) => span.maxY));
  const children = selected.map((node) => ({ ...node, x: node.x - minX, y: node.y - minY }));
  const group: GroupNode = {
    id: createId("group"),
    name: DEFAULTS.nodeNames.group,
    type: "group",
    x: minX,
    y: minY,
    width: Math.max(1, maxX - minX),
    height: Math.max(1, maxY - minY),
    rotation: DEFAULTS.node.rotation,
    scaleX: DEFAULTS.node.scaleX,
    scaleY: DEFAULTS.node.scaleY,
    opacity: DEFAULTS.node.opacity,
    visible: DEFAULTS.node.visible,
    locked: DEFAULTS.node.locked,
    fill: null,
    stroke: null,
    strokeWidth: 0,
    strokeAlign: DEFAULTS.node.strokeAlign,
    strokeLineJoin: DEFAULTS.node.strokeLineJoin,
    strokeLineCap: DEFAULTS.node.strokeLineCap,
    effects: [],
    outline: DEFAULTS.node.outline,
    clip: DEFAULTS.node.clip,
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
  return { document: commitValid(bumpRevision(next)), group };
}

export function ungroupNode(doc: DesignDocument, groupId: string): DesignDocument {
  const next = cloneDocument(doc);
  const location = findNodeLocation(next, groupId);
  if (!location) throw new Error(`Node not found: ${groupId}`);
  if (location.node.type !== "group") throw new Error(`Node is not a group: ${groupId}`);
  const group = location.node;
  const restored = group.children.map((child) => bakeGroupIntoChild(group, child));
  const list = childrenOf(location.parent);
  list.splice(location.index, 1, ...restored);
  return commitValid(bumpRevision(next));
}

export function uniqueFrameName(doc: DesignDocument): string {
  const used = new Set((doc.pages[0]?.frames ?? []).map((frame) => frame.name));
  let index = 1;
  while (used.has(`Frame ${index}`)) index += 1;
  return `Frame ${index}`;
}

export function framePlacementToRight(doc: DesignDocument): { x: number; y: number } {
  const frames = doc.pages[0]?.frames ?? [];
  if (frames.length === 0) return { x: 0, y: 0 };
  const right = Math.max(...frames.map((frame) => frame.x + frame.width));
  return { x: right + DEFAULTS.frameGap, y: frames[frames.length - 1].y };
}

export function addFrame(
  doc: DesignDocument,
  nameOrInput?: string | FrameInput,
): { document: DesignDocument; frame: Frame } {
  const next = cloneDocument(doc);
  const page = next.pages[0];
  if (!page) throw new Error("Document has no pages");
  const frame = createFrame(nameOrInput ?? DEFAULTS.frameName);
  page.frames.push(frame);
  return { document: commitValid(bumpRevision(next)), frame };
}

export function deleteFrame(doc: DesignDocument, frameId: string): DesignDocument {
  if (listFrames(doc).length <= 1) {
    throw new Error("Cannot delete the last frame");
  }
  const next = cloneDocument(doc);
  for (const page of next.pages) {
    const index = page.frames.findIndex((frame) => frame.id === frameId);
    if (index === -1) continue;
    page.frames.splice(index, 1);
    return commitValid(bumpRevision(next));
  }
  throw new Error(`Frame not found: ${frameId}`);
}

export function updateFrame(
  doc: DesignDocument,
  frameId: string,
  patch: Partial<Pick<Frame, "name" | "x" | "y" | "width" | "height" | "fill" | "adjust" | "vignette">>,
): DesignDocument {
  const next = cloneDocument(doc);
  const frame = findFrame(next, frameId);
  if (!frame) throw new Error(`Frame not found: ${frameId}`);
  assertFramePatchKeys(patch as Record<string, unknown>);
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    (frame as unknown as Record<string, unknown>)[key] = value;
  }
  return commitValid(bumpRevision(next));
}

function cloneNodeWithNewIds(node: DesignNode): DesignNode {
  const copy = copyNodeFields(node);
  copy.id = createId(copy.type);
  if (copy.type === "group" && node.type === "group") {
    copy.children = node.children.map(cloneNodeWithNewIds);
  }
  return copy;
}

export function duplicateNodes(
  doc: DesignDocument,
  ids: string[],
  offset: { x?: number; y?: number } = {},
): { document: DesignDocument; nodes: DesignNode[] } {
  if (ids.length < 1) throw new Error("Select at least one node to duplicate");
  const next = cloneDocument(doc);
  const dx = offset.x ?? DEFAULTS.duplicateOffset;
  const dy = offset.y ?? DEFAULTS.duplicateOffset;
  const created: DesignNode[] = [];
  const locations = ids.map((id) => {
    const location = findNodeLocation(next, id);
    if (!location) throw new Error(`Node not found: ${id}`);
    return location;
  });
  const sorted = locations.slice().sort((a, b) => b.index - a.index);
  for (const location of sorted) {
    const clone = cloneNodeWithNewIds(location.node);
    clone.x += dx;
    clone.y += dy;
    const list = childrenOf(location.parent);
    list.splice(location.index + 1, 0, clone);
    created.push(clone);
  }
  created.reverse();
  return { document: commitValid(bumpRevision(next)), nodes: created };
}

/** A copy of `node` with the transforms of the groups around it baked in, for placing it on the frame itself. */
export function nodeOnFrame(node: DesignNode, ancestors: DesignNode[]): DesignNode {
  return ancestors.reduceRight((child, group) => bakeGroupIntoChild(group, child), node);
}

/** Paste copies of `nodes` (frame-space, see nodeOnFrame) with new ids on top of the frame, moved by `offset`. */
export function pasteNodes(
  doc: DesignDocument,
  nodes: DesignNode[],
  frameId: string,
  offset: number,
): { document: DesignDocument; nodes: DesignNode[] } {
  const next = cloneDocument(doc);
  const created = nodes.map((node) => {
    const copy = cloneNodeWithNewIds(node);
    copy.x += offset;
    copy.y += offset;
    return copy;
  });
  requireFrame(next, frameId).children.push(...created);
  return { document: commitValid(bumpRevision(next)), nodes: created };
}

function fillOf(node: DesignNode): Paint {
  return "fill" in node ? node.fill : null;
}

function strokeOf(node: DesignNode): Paint {
  return "stroke" in node ? node.stroke : null;
}

export function booleanNodes(
  doc: DesignDocument,
  ids: string[],
  op: BooleanOp,
  radius = 0,
): { document: DesignDocument; node: PathNode } {
  if (ids.length < 1) throw new Error("Boolean operation needs at least one node");
  const next = cloneDocument(doc);
  const locations = ids.map((id) => {
    const location = findNodeLocation(next, id);
    if (!location) throw new Error(`Node not found: ${id}`);
    return location;
  });
  const parent = locations[0].parent;
  if (locations.some((location) => location.parent !== parent)) {
    throw new Error("Boolean operands must share the same parent");
  }
  const selected = locations.map((location) => location.node);
  const first = selected[0];
  const result = pathNodeFromBoolean(
    selected,
    op,
    {
      fill: fillOf(first),
      stroke: strokeOf(first),
      strokeWidth: "strokeWidth" in first ? first.strokeWidth : 0,
      strokeAlign: first.strokeAlign,
      strokeLineJoin: first.strokeLineJoin,
      strokeLineCap: first.strokeLineCap,
      effects: structuredClone(first.effects),
      opacity: first.opacity,
    },
    radius,
  );
  const idSet = new Set(ids);
  const firstIndex = locations[0].index;
  const removedBefore = locations.filter((location) => location.index < firstIndex).length;
  const insertAt = firstIndex - removedBefore;
  const list = childrenOf(parent);
  const remaining = list.filter((node) => !idSet.has(node.id));
  remaining.splice(insertAt, 0, result);
  if (Array.isArray(parent)) {
    parent.splice(0, parent.length, ...remaining);
  } else {
    parent.children = remaining;
  }
  return { document: commitValid(bumpRevision(next)), node: result };
}

export function replaceNode(
  doc: DesignDocument,
  nodeId: string,
  replacement: DesignNode,
): { document: DesignDocument; node: DesignNode } {
  const next = cloneDocument(doc);
  const location = findNodeLocation(next, nodeId);
  if (!location) throw new Error(`Node not found: ${nodeId}`);
  childrenOf(location.parent)[location.index] = replacement;
  return { document: commitValid(bumpRevision(next)), node: replacement };
}

export function nodeInFrameSpace(node: DesignNode, ancestors: DesignNode[]) {
  const m = nodeFrameMatrix(node, ancestors);
  const origin = apply(m, 0, 0);
  const pivot = nodePivot(node);
  const center = apply(m, pivot.x, pivot.y);
  return {
    x: origin.x,
    y: origin.y,
    width: node.width,
    height: node.height,
    rotation: (Math.atan2(m.b, m.a) * 180) / Math.PI,
    centerX: center.x,
    centerY: center.y,
  };
}

export function nodeTransformAttr(node: DesignNode): string {
  const { x: cx, y: cy } = nodePivot(node);
  const rotate = node.rotation ? ` rotate(${node.rotation} ${cx} ${cy})` : "";
  const sx = node.scaleX ?? 1;
  const sy = node.scaleY ?? 1;
  const scale =
    sx !== 1 || sy !== 1 ? ` translate(${cx} ${cy}) scale(${sx} ${sy}) translate(${-cx} ${-cy})` : "";
  return `translate(${node.x} ${node.y})${rotate}${scale}`;
}

export function ancestorTransformAttr(ancestors: DesignNode[]): string {
  return ancestors.map((ancestor) => nodeTransformAttr(ancestor)).join(" ");
}

export function frameDeltaToLocal(
  dx: number,
  dy: number,
  ancestors: DesignNode[],
  node?: DesignNode,
): { x: number; y: number } {
  const m = node
    ? nodeFrameMatrix(node, ancestors)
    : ancestorMatrix(ancestors);
  return applyLinear(invert(m), dx, dy);
}

export function movedPosition(node: DesignNode, ancestors: DesignNode[], dx: number, dy: number) {
  const local = frameDeltaToLocal(dx, dy, ancestors);
  return { x: node.x + local.x, y: node.y + local.y };
}

/** Move nodes by a frame-space delta, each in its own parent's space. */
export function moveByFrameDelta(doc: DesignDocument, ids: string[], dx: number, dy: number): DesignDocument {
  return updateNodes(
    doc,
    ids.flatMap((id) => {
      const location = findNodeLocation(doc, id);
      if (!location) return [];
      return [{ id, patch: movedPosition(location.node, location.ancestors, dx, dy) }];
    }),
  );
}

export function renameNode(doc: DesignDocument, nodeId: string, name: string): DesignDocument {
  return updateNodes(doc, [{ id: nodeId, patch: { name } }]);
}
