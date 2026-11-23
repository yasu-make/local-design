import type { Tool } from "./App";

export const RESIZE_HANDLE_IDS = ["nw", "n", "ne", "e", "se", "s", "sw", "w"] as const;
export type ResizeHandleId = (typeof RESIZE_HANDLE_IDS)[number];

const RESIZE_HANDLE_BASE_ANGLE: Record<ResizeHandleId, number> = {
  n: 0,
  ne: 45,
  e: 90,
  se: 135,
  s: 180,
  sw: 225,
  w: 270,
  nw: 315,
};

const RESIZE_CURSOR_BY_ANGLE = {
  0: "ns-resize",
  45: "nesw-resize",
  90: "ew-resize",
  135: "nwse-resize",
} as const;

export type HoverTarget =
  | { type: "empty" }
  | { type: "node"; locked: boolean }
  | { type: "resize"; handle: ResizeHandleId; rotation: number; locked: boolean }
  | { type: "rotate"; rotation: number; locked: boolean }
  | { type: "path-anchor"; index: number; closePath: boolean };

export type ActiveInteraction =
  | { type: "pan" }
  | { type: "move" }
  | { type: "resize"; handle: ResizeHandleId; rotation: number }
  | { type: "rotate"; rotation: number }
  | { type: "draw"; tool: Tool }
  | { type: "path-drag" };

export interface CursorInput {
  tool: Tool;
  spaceDown: boolean;
  hover: HoverTarget;
  interaction: ActiveInteraction | null;
}

export type CanvasHit =
  | { kind: "empty" }
  | { kind: "handle"; handle: string; nodeId: string | null }
  | { kind: "path-anchor"; index: number }
  | { kind: "node"; nodeId: string };

export function isResizeHandle(id: string): id is ResizeHandleId {
  return (RESIZE_HANDLE_IDS as readonly string[]).includes(id);
}

export function hoverEquals(a: HoverTarget, b: HoverTarget): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Quantize a handle's visual angle to one of the four CSS resize cursors. */
export function resizeCursor(handle: ResizeHandleId, rotationDeg: number): string {
  const base = RESIZE_HANDLE_BASE_ANGLE[handle];
  const angle = ((base + rotationDeg) % 180 + 180) % 180;
  const snapped = Math.round(angle / 45) * 45;
  const bin = (snapped === 180 ? 0 : snapped) as 0 | 45 | 90 | 135;
  return RESIZE_CURSOR_BY_ANGLE[bin];
}

export function snapDegrees(value: number, step: number): number {
  const snapped = Math.round(value / step) * step;
  return ((snapped % 360) + 360) % 360;
}

const rotateCursorCache = new Map<number, string>();

function rotateCursorSvg(rotationDeg: number): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><g transform="rotate(${rotationDeg} 12 12)" fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="M17 8.2a6.2 6.2 0 1 1-10 0" stroke="#fff" stroke-width="3.4"/><path d="M17 5.2v3h-3" stroke="#fff" stroke-width="3.4"/><path d="M7 8.2H4.2V5.2" stroke="#fff" stroke-width="3.4"/><path d="M17 8.2a6.2 6.2 0 1 1-10 0" stroke="#111" stroke-width="1.55"/><path d="M17 5.2v3h-3" stroke="#111" stroke-width="1.55"/><path d="M7 8.2H4.2V5.2" stroke="#111" stroke-width="1.55"/></g></svg>`;
}

/** Custom rotate cursor; snapped to 45° and rotated with the node. */
export function rotateCursor(rotationDeg: number): string {
  const snapped = snapDegrees(rotationDeg, 45);
  const cached = rotateCursorCache.get(snapped);
  if (cached) return cached;
  const url = `url("data:image/svg+xml,${encodeURIComponent(rotateCursorSvg(snapped))}") 12 12, default`;
  rotateCursorCache.set(snapped, url);
  return url;
}

function cursorForInteraction(interaction: ActiveInteraction): string {
  switch (interaction.type) {
    case "pan":
      return "grabbing";
    case "move":
      return "default";
    case "resize":
      return resizeCursor(interaction.handle, interaction.rotation);
    case "rotate":
      return rotateCursor(interaction.rotation);
    case "draw":
      return interaction.tool === "text" ? "text" : "crosshair";
    case "path-drag":
      return "crosshair";
  }
}

function cursorForHover(tool: Tool, hover: HoverTarget): string {
  if (tool === "select") {
    if (hover.type === "resize") {
      return hover.locked ? "not-allowed" : resizeCursor(hover.handle, hover.rotation);
    }
    if (hover.type === "rotate") {
      return hover.locked ? "not-allowed" : rotateCursor(hover.rotation);
    }
    if (hover.type === "node") {
      return hover.locked ? "not-allowed" : "default";
    }
    return "default";
  }

  if (tool === "text") return "text";

  if (tool === "path") {
    if (hover.type === "path-anchor") return hover.closePath ? "pointer" : "move";
    return "crosshair";
  }

  if (tool === "rect" || tool === "ellipse" || tool === "line" || tool === "image") {
    return "crosshair";
  }

  return "default";
}

/**
 * Single source of truth for the editor canvas cursor.
 * Active drag wins over Space-pan hover, which wins over tool + hover.
 */
export function editorCursor(input: CursorInput): string {
  if (input.interaction) return cursorForInteraction(input.interaction);
  if (input.spaceDown) return "grab";
  return cursorForHover(input.tool, input.hover);
}

export function canvasHitFromElement(target: EventTarget | null): CanvasHit {
  if (!(target instanceof Element)) return { kind: "empty" };
  const handleEl = target.closest("[data-handle]");
  if (handleEl) {
    const handle = handleEl.getAttribute("data-handle");
    if (handle) {
      return {
        kind: "handle",
        handle,
        nodeId: handleEl.getAttribute("data-node-id"),
      };
    }
  }
  const anchorEl = target.closest("[data-path-anchor]");
  if (anchorEl) {
    return { kind: "path-anchor", index: Number(anchorEl.getAttribute("data-path-anchor")) };
  }
  const nodeEl = target.closest("[data-node-id]");
  if (nodeEl) {
    const nodeId = nodeEl.getAttribute("data-node-id");
    if (nodeId) return { kind: "node", nodeId };
  }
  return { kind: "empty" };
}

export function lockDocumentCursor(cursor: string): void {
  const root = document.documentElement;
  root.dataset.editorCursor = "true";
  root.style.cursor = cursor;
}

export function unlockDocumentCursor(): void {
  const root = document.documentElement;
  delete root.dataset.editorCursor;
  root.style.cursor = "";
}
