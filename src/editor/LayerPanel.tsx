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
  onSelect: (id: string, additive: boolean) => void;
  onRename: (id: string, name: string) => void;
  onToggleVisible: (id: string) => void;
  onToggleLocked: (id: string) => void;
  onReorder: (id: string, direction: "up" | "down") => void;
}

interface Props extends LayerHandlers {
  frame: Frame;
  frames: Frame[];
  onSelectFrame: (id: string) => void;
  onAddFrame: () => void;
  onRenameFrame: (id: string, name: string) => void;
  onDeleteFrame: (id: string) => void;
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
}: Props) {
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
        nodes={[...frame.children].reverse()}
        selectedIds={selectedIds}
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

function LayerList(props: LayerHandlers & { nodes: DesignNode[]; depth: number }) {
  return (
    <div className="layer-list">
      {props.nodes.map((node) => {
        const TypeIcon = TYPE_ICONS[node.type];
        return (
          <div key={node.id}>
            <div
              className={`layer ${props.selectedIds.includes(node.id) ? "selected" : ""}`}
              data-testid={`layer-${node.id}`}
              style={{ paddingLeft: 6 + props.depth * 12 }}
              onClick={(event) => props.onSelect(node.id, event.shiftKey)}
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
                onFocus={() => props.onSelect(node.id, false)}
                // Shift+click selects like the rest of the row, so it must not focus (and rename) the name.
                onMouseDown={(event) => {
                  if (event.shiftKey) event.preventDefault();
                }}
                onClick={(event) => {
                  event.stopPropagation();
                  props.onSelect(node.id, event.shiftKey);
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
              <LayerList {...props} nodes={[...node.children].reverse()} depth={props.depth + 1} />
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
