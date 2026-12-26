import { ActiveEditor } from "./activeEditor";
import {
  Search,
  X,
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
import { useContext, useEffect, useMemo, useRef, useState } from "react";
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
  onSelect: (id: string, click: LayerClick, rows: string[]) => void;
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
  onLocate: (id: string) => void;
  onBatch: (patch: { visible?: boolean; locked?: boolean }) => void;
  changed: Set<string>;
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
function useLayerDrag(enabled: boolean, onMove: (id: string, index: number) => void) {
  const [drop, setDrop] = useState<LayerDrop | null>(null);
  const latestMove = useRef(onMove);
  latestMove.current = onMove;
  const cleanup = useRef<(() => void) | null>(null);
  useEffect(() => () => cleanup.current?.(), [enabled]);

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
  onLocate,
  onBatch,
  changed,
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
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState("");
  const [collapsed, setCollapsed] = useState(new Set<string>());
  const search = useRef<HTMLInputElement>(null);
  const tree = useRef<HTMLDivElement>(null);
  const term = query.trim().toLowerCase();
  const { rows, matches, picked, parents } = useMemo(() => {
    const rows: string[] = [];
    const matches: DesignNode[] = [];
    const picked: DesignNode[] = [];
    const selected = new Set(selectedIds);
    const parents = new Map<string, string>();
    function visit(nodes: DesignNode[], hidden = false, parent?: string) {
      for (let i = nodes.length - 1; i >= 0; i--) {
        const node = nodes[i];
        if (parent) parents.set(node.id, parent);
        if (selected.has(node.id)) picked.push(node);
        const match = !term || node.name.toLowerCase().includes(term) || node.type.includes(term);
        const start = rows.length;
        if (match && !hidden) matches.push(node);
        if (node.type === "group") visit(node.children, hidden || (!term && collapsed.has(node.id)), node.id);
        if (!hidden && (match || rows.length > start)) rows.splice(start, 0, node.id);
      }
    }
    visit(frame.children);
    return { rows, matches, picked, parents };
  }, [frame.children, collapsed, selectedIds, term]);
  const visible = new Set(rows);
  const mounted = useLayerWindow(tree, rows);
  const [focused, setFocused] = useState<string>();
  if (focused) mounted.add(focused);
  const hide = picked.some(node => node.visible);
  const lock = picked.some(node => !node.locked);
  const active = useContext(ActiveEditor);
  function closeSearch() { setQuery(""); setSearching(false); }
  useEffect(() => {
    if (!active) return;
    const key = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "f" || document.querySelector(".modal-backdrop")) return;
      event.preventDefault();
      setSearching(true);
      search.current?.select();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [active]);
  const previousSelection = useRef<string[]>([]);
  useEffect(() => {
    const id = selectedIds.at(-1);
    if (!id || term || previousSelection.current === selectedIds) return;
    const row = tree.current?.querySelector(`[data-layer-id="${CSS.escape(id)}"]`);
    if (!row && parents.has(id)) {
      const next = new Set(collapsed);
      for (let parent = parents.get(id); parent; parent = parents.get(parent)) next.delete(parent);
      if (next.size !== collapsed.size) {
        setCollapsed(next);
        return;
      }
    }
    previousSelection.current = selectedIds;
    row?.scrollIntoView({ block: "nearest" });
  }, [selectedIds, term, collapsed, parents]);
  function toggle(id: string) {
    const next = new Set(collapsed);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setCollapsed(next);
  }
  const { drop, onRowPointerDown } = useLayerDrag(active, onMove);
  return (
    <aside className="panel layers-panel" data-testid="layer-panel">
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
      <div className="panel-heading">
        <h2>{COPY.layers} <span>{term ? matches.length : rows.length}</span></h2>
        <IconButton label={COPY.findLayers} shortcut="⌘/Ctrl F" active={searching} data-testid="find-layers"
          onClick={() => searching ? closeSearch() : setSearching(true)}><Search size={14} /></IconButton>
      </div>
      {searching && <div className="layer-search">
        <input autoFocus ref={search} aria-label={COPY.findLayers} placeholder={COPY.layerQuery} data-testid="layer-search"
          value={query} onChange={event => setQuery(event.target.value)}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === "Escape") closeSearch();
            if (event.key === "Enter" && matches[0]) {
              onLocate(matches[0].id);
              closeSearch();
            }
          }} />
        <button aria-label={COPY.closeSearch} onClick={closeSearch}><X size={13} /></button>
      </div>}
      {picked.length > 1 && <div className="layer-batch">
        <span>{picked.length} selected</span>
        <button data-testid="batch-visible" onClick={() => onBatch({ visible: !hide })}>{hide ? COPY.hide : COPY.show}</button>
        <button data-testid="batch-lock" onClick={() => onBatch({ locked: lock })}>{lock ? COPY.lock : COPY.unlock}</button>
      </div>}
      <div ref={tree} className="layer-tree"
        onFocus={event => setFocused(event.target.closest<HTMLElement>("[data-layer-id]")?.dataset.layerId)}
        onBlur={() => setFocused(undefined)}
      >
        {!rows.length && <p>{term ? COPY.noLayers : COPY.drawLayer}</p>}
        <LayerList
          visible={visible}
          mounted={mounted}
          rows={rows}
          changed={changed}
          toggle={toggle}
          collapsed={collapsed}
          filtering={!!term}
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
      </div>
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

// Keep lightweight rows for scrolling, selection and group drop targets. Mount the
// controls only near the viewport, retaining the focused field during a rename.
function useLayerWindow(tree: React.RefObject<HTMLDivElement | null>, rows: string[]) {
  const [range, setRange] = useState({ start: 0, end: 32 });
  useEffect(() => {
    const el = tree.current!;
    const update = () => {
      const start = Math.max(0, Math.floor(el.scrollTop / 28) - 5);
      const end = Math.ceil((el.scrollTop + el.clientHeight) / 28) + 5;
      setRange(old => old.start === start && old.end === end ? old : { start, end });
    };
    const observer = new ResizeObserver(update);
    observer.observe(el);
    el.addEventListener("scroll", update);
    return () => {
      observer.disconnect();
      el.removeEventListener("scroll", update);
    };
  }, [tree]);
  return new Set(rows.slice(range.start, range.end));
}

function LayerList(
  props: LayerHandlers & {
    /** Back to front, as stored; listed front first. */
    siblings: DesignNode[];
    rows: string[];
    visible: Set<string>;
    mounted: Set<string>;
    changed: Set<string>;
    toggle: (id: string) => void;
    collapsed: Set<string>;
    filtering: boolean;
    depth: number;
    drop: LayerDrop | null;
    onRowPointerDown: RowPointerDown;
  },
) {
  return (
    <div className="layer-list">
      {[...props.siblings].reverse().map((node) => {
        if (!props.visible.has(node.id)) return null;
        const expanded = props.filtering || !props.collapsed.has(node.id);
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
              data-hidden={!node.visible}
              data-changed={props.changed.has(node.id)}
              style={{ paddingLeft: (node.type === "group" ? 0 : 22) + Math.min(props.depth, 5) * 10 }}
              onClick={(event) => props.onSelect(node.id, layerClick(event), props.rows)}
              onPointerDown={(event) => !props.filtering && props.onRowPointerDown(event, node, props.siblings)}
            >
              {props.mounted.has(node.id) && <>
                {node.type === "group" && (
                  <button className="icon disclosure" data-testid={`fold-${node.id}`} aria-expanded={expanded}
                    aria-label={expanded ? COPY.collapseGroup : COPY.expandGroup} disabled={props.filtering}
                    onClick={event => { event.stopPropagation(); props.toggle(node.id); }}>
                    <ChevronDown size={13} />
                  </button>
                )}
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
                  title={node.name}
                  value={node.name}
                  data-testid={`layer-name-${node.id}`}
                  data-doc-content
                  required
                  aria-label={COPY.layerName}
                  onCommit={(name) => props.onRename(node.id, name)}
                  // Focus from the keyboard selects the row; a click selects through the row's onClick.
                  onFocus={() => props.onSelect(node.id, "replace", props.rows)}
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
              </>}
            </div>
            {node.type === "group" && expanded ? (
              <LayerList {...props} siblings={node.children} depth={props.depth + 1} />
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
