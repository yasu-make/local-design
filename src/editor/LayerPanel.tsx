import {
  Check,
  ChevronDown,
  ChevronUp,
  Circle,
  Eye,
  EyeOff,
  Folder,
  Image as ImageIcon,
  Lock,
  LockOpen,
  Minus,
  PenTool,
  Plus,
  Square,
  Trash2,
  Type,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { DesignNode, Frame } from "../core/types";
import { COPY } from "./copy";
import { TextField } from "./fields";
import { IconButton } from "./IconButton";
import { DRAG_THRESHOLD, layerDropIndex, type LayerClick } from "./selection";

/** Shift picks a range, Cmd (mac) or Ctrl adds or removes one row, a plain click selects only the row. */
function layerClick(event: { shiftKey: boolean; metaKey: boolean; ctrlKey: boolean }): LayerClick {
  return event.shiftKey ? "range" : event.metaKey || event.ctrlKey ? "toggle" : "replace";
}

const TYPE_ICONS: Record<DesignNode["type"], LucideIcon> = {
  rect: Square,
  ellipse: Circle,
  line: Minus,
  path: PenTool,
  text: Type,
  image: ImageIcon,
  group: Folder,
};

interface LayerHandlers {
  selectedIds: string[];
  onSelect: (id: string, click: LayerClick) => void;
  onRename: (id: string, name: string) => void;
  onToggleVisible: (id: string) => void;
  onToggleLocked: (id: string) => void;
  onReorder: (id: string, direction: "up" | "down") => void;
}

type RowPointerDown = (event: React.PointerEvent<HTMLElement>, node: DesignNode, siblings: DesignNode[]) => void;

/** Where a dragged row would land: above or below a sibling row. */
interface LayerDrop {
  id: string;
  place: "above" | "below";
}

interface Props extends LayerHandlers {
  frame: Frame;
  frames: Frame[];
  onSelectFrame: (id: string) => void;
  onAddFrame: () => void;
  onRenameFrame: (id: string, name: string) => void;
  onDeleteFrame: (id: string) => void;
  /** Move a node to `index` among its siblings (reorderNodes' "index"). */
  onMove: (id: string, index: number) => void;
}

/**
 * Drag a layer row up or down among its siblings. Moving into or out of a group is not offered (仮), and a
 * locked row is neither dragged nor dropped next to. Escape and pointercancel drop the drag.
 */
function useLayerDrag(onMove: (id: string, index: number) => void) {
  const [drop, setDrop] = useState<LayerDrop | null>(null);
  const latestMove = useRef(onMove);
  latestMove.current = onMove;
  const cleanup = useRef<(() => void) | null>(null);
  useEffect(() => () => cleanup.current?.(), []);

  /** `siblings`: the dragged node's parent's children, back to front; only their rows take the drop. */
  const onRowPointerDown: RowPointerDown = (event, node, siblings) => {
    if (event.button !== 0 || node.locked || (event.target as Element).closest("button")) return;
    cleanup.current?.();
    const start = { x: event.clientX, y: event.clientY };
    let active = false;
    let target: LayerDrop | null = null;
    const show = (next: LayerDrop | null) => {
      target = next;
      setDrop(next);
    };
    const end = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", end);
      window.removeEventListener("keydown", key, true);
      document.body.classList.remove("layer-dragging");
      cleanup.current = null;
      show(null);
    };
    const move = (moveEvent: PointerEvent) => {
      if (!active) {
        if (Math.hypot(moveEvent.clientX - start.x, moveEvent.clientY - start.y) < DRAG_THRESHOLD) return;
        active = true;
        // A press on the name would otherwise go on selecting its text.
        if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur();
        window.getSelection()?.removeAllRanges();
        document.body.classList.add("layer-dragging");
      }
      const row = document.elementFromPoint(moveEvent.clientX, moveEvent.clientY)?.closest<HTMLElement>("[data-layer-id]");
      const ok =
        row &&
        row.dataset.layerId !== node.id &&
        siblings.some((sibling) => sibling.id === row.dataset.layerId) &&
        row.dataset.locked !== "true";
      if (!ok) return show(null);
      const box = row.getBoundingClientRect();
      const place = moveEvent.clientY < box.top + box.height / 2 ? "above" : "below";
      const id = row.dataset.layerId!;
      if (target?.id !== id || target?.place !== place) show({ id, place });
    };
    const up = () => {
      const landed = target;
      end();
      if (!landed) return;
      const index = layerDropIndex(siblings, node.id, landed.id, landed.place);
      if (index !== null) latestMove.current(node.id, index);
    };
    const key = (keyEvent: KeyboardEvent) => {
      if (keyEvent.key !== "Escape") return;
      // Only the drag ends; the selection and the tool stay as they are.
      keyEvent.preventDefault();
      keyEvent.stopImmediatePropagation();
      end();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", end);
    window.addEventListener("keydown", key, true);
    cleanup.current = end;
  };

  return { drop, onRowPointerDown };
}


export function LayerPanel({
  frame,
  frames,
  selectedIds,
  onSelect,
  onRename,
  onToggleVisible,
  onToggleLocked,
  onReorder,
  onSelectFrame,
  onAddFrame,
  onRenameFrame,
  onDeleteFrame,
  onMove,
}: Props) {
  const { drop, onRowPointerDown } = useLayerDrag(onMove);
  return (
    <aside className="panel" data-testid="layer-panel">
      <div className="panel-heading">
        <h2>{COPY.frames}</h2>
        <IconButton label={COPY.addFrame} data-testid="add-frame" onClick={onAddFrame}>
          <Plus size={14} strokeWidth={1.75} aria-hidden />
        </IconButton>
      </div>
      <FrameSwitcher
        frame={frame}
        frames={frames}
        onSelectFrame={onSelectFrame}
        onRenameFrame={onRenameFrame}
        onDeleteFrame={onDeleteFrame}
      />
      <h2>{COPY.layers}</h2>
      <LayerList
        siblings={frame.children}
        selectedIds={selectedIds}
        drop={drop}
        onRowPointerDown={onRowPointerDown}
        depth={0}
        onSelect={onSelect}
        onRename={onRename}
        onToggleVisible={onToggleVisible}
        onToggleLocked={onToggleLocked}
        onReorder={onReorder}
      />
    </aside>
  );
}

function FrameSwitcher({
  frame,
  frames,
  onSelectFrame,
  onRenameFrame,
  onDeleteFrame,
}: Pick<Props, "frame" | "frames" | "onSelectFrame" | "onRenameFrame" | "onDeleteFrame">) {
  const [open, setOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const root = useRef<HTMLDivElement | null>(null);
  const items = useRef<Array<HTMLButtonElement | null>>([]);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const currentIndex = frames.findIndex((item) => item.id === frame.id);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (root.current && !root.current.contains(event.target as Node)) setOpen(false);
    };
    window.addEventListener("pointerdown", onPointer);
    return () => window.removeEventListener("pointerdown", onPointer);
  }, [open]);

  const close = () => {
    setOpen(false);
    trigger.current?.focus();
  };

  const select = (id: string) => {
    close();
    if (id !== frame.id) onSelectFrame(id);
  };

  const focusItem = (index: number) => {
    const count = frames.length;
    items.current[((index % count) + count) % count]?.focus();
  };

  return (
    <div
      className="frame-switcher"
      ref={root}
      onBlur={(event) => {
        // Close when Tab moves focus elsewhere. A null relatedTarget (a click on a button that
        // does not take focus, as in Safari) is left to the pointerdown handler.
        const next = event.relatedTarget;
        if (next instanceof Node && !event.currentTarget.contains(next)) setOpen(false);
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && open) {
          event.preventDefault();
          event.stopPropagation();
          close();
        }
      }}
    >
      {editingId === frame.id ? (
        <TextField
          className="frame-switcher-trigger"
          value={frame.name}
          data-testid={`frame-tab-name-${frame.id}`}
          data-doc-content
          required
          aria-label={COPY.renameFrame}
          autoFocus
          onCommit={(name) => onRenameFrame(frame.id, name)}
          onBlur={() => setEditingId(null)}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === "Escape") {
              event.preventDefault();
              setEditingId(null);
            }
          }}
        />
      ) : (
        <button
          type="button"
          className="frame-switcher-trigger"
          data-testid="frame-switcher"
          ref={trigger}
          data-doc-content
          aria-label={`${COPY.switchFrame}: ${frame.name} (${currentIndex + 1}/${frames.length})`}
          title={COPY.switchFrameHint}
          aria-haspopup="listbox"
          aria-expanded={open}
          onClick={(event) => {
            // The second click of a double-click is for renaming, not for toggling the menu.
            if (event.detail < 2) setOpen((value) => !value);
          }}
          onDoubleClick={(event) => {
            event.preventDefault();
            setOpen(false);
            setEditingId(frame.id);
          }}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              setOpen(true);
              requestAnimationFrame(() => focusItem(currentIndex));
            }
          }}
        >
          <span className="frame-switcher-name">{frame.name}</span>
          <span className="frame-switcher-count">
            {currentIndex + 1}/{frames.length}
          </span>
          <ChevronDown size={13} strokeWidth={1.75} aria-hidden />
        </button>
      )}
      {open ? (
        <ul
          className="frame-menu"
          data-testid="frame-list"
          role="listbox"
          aria-label={COPY.frames}
          // Keep tool and delete shortcuts in App from firing while the menu has focus.
          onKeyDown={(event) => {
            event.stopPropagation();
            if (event.key === "Escape") {
              event.preventDefault();
              close();
            }
          }}
        >
          {frames.map((item, index) => (
            <li key={item.id} role="presentation" className={`frame-tab ${item.id === frame.id ? "active" : ""}`}>
              <button
                type="button"
                role="option"
                aria-selected={item.id === frame.id}
                className="frame-tab-name"
                data-testid={`frame-tab-${item.id}`}
                data-doc-content
                ref={(el) => {
                  items.current[index] = el;
                }}
                onClick={() => select(item.id)}
                onKeyDown={(event) => {
                  if (event.key === "ArrowDown") {
                    event.preventDefault();
                    focusItem(index + 1);
                  } else if (event.key === "ArrowUp") {
                    event.preventDefault();
                    focusItem(index - 1);
                  }
                }}
              >
                <Check
                  className="frame-tab-check"
                  size={12}
                  strokeWidth={2}
                  aria-hidden
                  style={{ visibility: item.id === frame.id ? "visible" : "hidden" }}
                />
                <span className="frame-tab-label">{item.name}</span>
                <span className="frame-tab-size">
                  {item.width}×{item.height}
                </span>
              </button>
              {frames.length > 1 ? (
                <button
                  type="button"
                  className="icon"
                  data-testid={`delete-frame-${item.id}`}
                  aria-label={COPY.deleteFrame}
                  title={COPY.deleteFrame}
                  onClick={(event) => {
                    event.stopPropagation();
                    close();
                    onDeleteFrame(item.id);
                  }}
                >
                  <Trash2 size={12} strokeWidth={1.75} aria-hidden />
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function LayerList(
  props: LayerHandlers & {
    /** Back to front, as stored; listed front first. */
    siblings: DesignNode[];
    depth: number;
    drop: LayerDrop | null;
    onRowPointerDown: RowPointerDown;
  },
) {
  return (
    <div className="layer-list">
      {[...props.siblings].reverse().map((node) => {
        const TypeIcon = TYPE_ICONS[node.type];
        const place = props.drop?.id === node.id ? props.drop.place : null;
        return (
          // The block holds the row and, for a group, its children: "below" a group is below all of it.
          <div key={node.id} className="layer-block">
            {place ? (
              <div className={`layer-drop-indicator ${place}`} data-testid="layer-drop-indicator" aria-hidden />
            ) : null}
            <div
              className={`layer ${props.selectedIds.includes(node.id) ? "selected" : ""}`}
              data-testid={`layer-${node.id}`}
              data-layer-id={node.id}
              data-locked={node.locked}
              style={{ paddingLeft: 6 + props.depth * 12 }}
              onClick={(event) => props.onSelect(node.id, layerClick(event))}
              onPointerDown={(event) => props.onRowPointerDown(event, node, props.siblings)}
            >
              <button
                type="button"
                className="icon"
                data-testid={`layer-hide-${node.id}`}
                aria-label={node.visible ? COPY.hide : COPY.show}
                title={node.visible ? COPY.hide : COPY.show}
                onClick={(event) => {
                  event.stopPropagation();
                  props.onToggleVisible(node.id);
                }}
              >
                {node.visible ? (
                  <Eye size={13} strokeWidth={1.75} aria-hidden />
                ) : (
                  <EyeOff size={13} strokeWidth={1.75} aria-hidden />
                )}
              </button>
              <button
                type="button"
                className="icon"
                data-testid={`layer-lock-${node.id}`}
                aria-label={node.locked ? COPY.unlock : COPY.lock}
                title={node.locked ? COPY.unlock : COPY.lock}
                onClick={(event) => {
                  event.stopPropagation();
                  props.onToggleLocked(node.id);
                }}
              >
                {node.locked ? (
                  <Lock size={13} strokeWidth={1.75} aria-hidden />
                ) : (
                  <LockOpen size={13} strokeWidth={1.75} aria-hidden />
                )}
              </button>
              <TypeIcon className="layer-type" size={13} strokeWidth={1.75} aria-hidden />
              <TextField
                type="text"
                value={node.name}
                data-testid={`layer-name-${node.id}`}
                data-doc-content
                required
                aria-label={COPY.layerName}
                onCommit={(name) => props.onRename(node.id, name)}
                // Focus from the keyboard selects the row; a click selects through the row's onClick.
                onFocus={() => props.onSelect(node.id, "replace")}
                // A modified click selects like the rest of the row, so it must not focus (and rename) the name.
                onMouseDown={(event) => {
                  if (layerClick(event) !== "replace") event.preventDefault();
                }}
              />
              <button
                type="button"
                className="icon"
                data-testid={`layer-up-${node.id}`}
                aria-label={COPY.bringForward}
                title={COPY.bringForward}
                onClick={(event) => {
                  event.stopPropagation();
                  props.onReorder(node.id, "up");
                }}
              >
                <ChevronUp size={13} strokeWidth={1.75} aria-hidden />
              </button>
              <button
                type="button"
                className="icon"
                data-testid={`layer-down-${node.id}`}
                aria-label={COPY.sendBackward}
                title={COPY.sendBackward}
                onClick={(event) => {
                  event.stopPropagation();
                  props.onReorder(node.id, "down");
                }}
              >
                <ChevronDown size={13} strokeWidth={1.75} aria-hidden />
              </button>
            </div>
            {node.type === "group" ? (
              <LayerList {...props} siblings={node.children} depth={props.depth + 1} />
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
