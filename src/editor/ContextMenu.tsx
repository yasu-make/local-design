import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { ContextMenuActionId, ContextMenuEntry } from "./contextMenuItems";

type ContextMenuResolution = { kind: "native" } | { kind: "open"; nodeId: string | null };

export function resolveContextMenuEvent(target: EventTarget | null): ContextMenuResolution {
  if (!(target instanceof Element)) return { kind: "native" };
  if (isEditableField(target)) return { kind: "native" };
  if (!target.closest("[data-testid='canvas-viewport'], [data-testid='layer-panel']")) {
    return { kind: "native" };
  }
  return { kind: "open", nodeId: nodeIdFromContextMenuTarget(target) };
}

/** Form fields keep their own keys and context menu. */
export function isEditableField(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return Boolean(target.closest("input, textarea, select, [contenteditable='true'], [contenteditable='']"));
}

function nodeIdFromContextMenuTarget(target: Element): string | null {
  const nodeEl = target.closest("[data-node-id]");
  const attr = nodeEl?.getAttribute("data-node-id");
  if (attr) return attr;
  const layer = target.closest(".layer");
  const testId = layer?.getAttribute("data-testid");
  if (testId?.startsWith("layer-")) return testId.slice("layer-".length);
  return null;
}

interface Props {
  x: number;
  y: number;
  items: ContextMenuEntry[];
  onClose: () => void;
  onAction: (id: ContextMenuActionId) => void;
}

export function ContextMenu({ x, y, items, onClose, onAction }: Props) {
  const menuRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x, y });
  const enabledIndexes = useMemo(
    () =>
      items.flatMap((item, index) =>
        item.type === "item" && !item.disabled ? [index] : [],
      ),
    [items],
  );
  const [activeIndex, setActiveIndex] = useState(() => enabledIndexes[0] ?? 0);

  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const pad = 8;
    let nextX = x;
    let nextY = y;
    if (nextX + rect.width > window.innerWidth - pad) nextX = x - rect.width;
    if (nextY + rect.height > window.innerHeight - pad) nextY = y - rect.height;
    nextX = Math.min(Math.max(pad, nextX), Math.max(pad, window.innerWidth - rect.width - pad));
    nextY = Math.min(Math.max(pad, nextY), Math.max(pad, window.innerHeight - rect.height - pad));
    setPos({ x: nextX, y: nextY });
  }, [x, y, items]);

  useEffect(() => {
    menuRef.current?.focus();
  }, []);

  useEffect(() => {
    const close = () => onClose();
    const onScroll = (event: Event) => {
      // The property inspector can finish scrolling after a preview collapses.
      // Its layout does not move a menu anchored to the canvas or layer list.
      if (event.target instanceof Element && event.target.closest(".panel.right")) return;
      close();
    };
    const onPointerDown = (event: PointerEvent) => {
      const el = menuRef.current;
      if (el && event.target instanceof Node && el.contains(event.target)) return;
      close();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        close();
        return;
      }
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        event.stopPropagation();
        if (enabledIndexes.length === 0) return;
        setActiveIndex((current) => {
          const pos = enabledIndexes.indexOf(current);
          const start = pos === -1 ? 0 : pos;
          const delta = event.key === "ArrowDown" ? 1 : -1;
          const next = (start + delta + enabledIndexes.length) % enabledIndexes.length;
          return enabledIndexes[next] ?? current;
        });
        return;
      }
      if (event.key === "Enter") {
        event.preventDefault();
        event.stopPropagation();
        const item = items[activeIndex];
        if (item?.type === "item" && !item.disabled) onAction(item.id);
        return;
      }
      close();
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("wheel", close, true);
    window.addEventListener("blur", close);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("wheel", close, true);
      window.removeEventListener("blur", close);
      window.removeEventListener("resize", close);
    };
  }, [onClose, onAction, items, activeIndex, enabledIndexes]);

  return createPortal(
    <div
      ref={menuRef}
      className="context-menu"
      role="menu"
      tabIndex={-1}
      data-testid="context-menu"
      style={{ left: pos.x, top: pos.y }}
    >
      {items.map((item, index) => {
        if (item.type === "separator") {
          return <div key={`sep-${index}`} className="context-menu-separator" role="separator" />;
        }
        const active = index === activeIndex;
        return (
          <button
            key={item.id}
            type="button"
            role="menuitem"
            className={`context-menu-item${active ? " active" : ""}`}
            data-testid={`context-menu-${item.id}`}
            aria-label={item.label}
            aria-disabled={item.disabled || undefined}
            disabled={item.disabled}
            onMouseEnter={() => {
              if (!item.disabled) setActiveIndex(index);
            }}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={() => {
              if (item.disabled) return;
              onAction(item.id);
            }}
          >
            <span>{item.label}</span>
            {item.shortcut ? <span className="context-menu-shortcut">{item.shortcut}</span> : null}
          </button>
        );
      })}
    </div>,
    document.body,
  );
}
