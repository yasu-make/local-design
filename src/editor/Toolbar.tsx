import { ActiveEditor } from "./activeEditor";
import {
  Circle,
  Copy,
  Download,
  FilePlus,
  FolderOpen,
  Group,
  Image as ImageIcon,
  Minus,
  MousePointer2,
  PenTool,
  Plus,
  Redo2,
  Save,
  Square,
  SquareDashed,
  Type,
  Undo2,
  Ungroup,
  type LucideIcon,
} from "lucide-react";
import { useContext, useCallback, useEffect, useRef, useState } from "react";
import type { Tool } from "./App";
import type { RecentFile } from "./api";
import { modShortcut, platformModKey } from "./contextMenuItems";
import { AppIcon } from "./AppIcon";
import { COPY } from "./copy";
import { IconButton } from "./IconButton";

const tools: Array<{ id: Tool; label: string; shortcut?: string; icon: LucideIcon }> = [
  { id: "select", label: COPY.tools.select, shortcut: COPY.shortcuts.select, icon: MousePointer2 },
  { id: "rect", label: COPY.tools.rect, shortcut: COPY.shortcuts.rect, icon: Square },
  { id: "ellipse", label: COPY.tools.ellipse, shortcut: COPY.shortcuts.ellipse, icon: Circle },
  { id: "line", label: COPY.tools.line, shortcut: COPY.shortcuts.line, icon: Minus },
  { id: "path", label: COPY.tools.path, shortcut: COPY.shortcuts.path, icon: PenTool },
  { id: "text", label: COPY.tools.text, shortcut: COPY.shortcuts.text, icon: Type },
  { id: "image", label: COPY.tools.image, icon: ImageIcon },
];

interface Props {
  onHome: () => void;
  tool: Tool;
  filePath: string;
  recent: RecentFile[];
  canUndo: boolean;
  canRedo: boolean;
  zoom: number;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onZoomFit: () => void;
  onZoomReset: () => void;
  onTool: (tool: Tool) => void;
  onUndo: () => void;
  onRedo: () => void;
  onSave: () => void;
  onGroup: () => void;
  onUngroup: () => void;
  onDuplicate: () => void;
  onExport: () => void;
  onNew: () => void;
  onOpen: () => void;
  onOpenRecent: (path: string) => void;
  safeArea: boolean;
  onToggleSafeArea: () => void;
}

function fileNameOf(filePath: string): string {
  const parts = filePath.split(/[/\\]/);
  return parts[parts.length - 1] || filePath;
}

export function Toolbar({
  onHome,
  tool,
  filePath,
  recent,
  canUndo,
  canRedo,
  zoom,
  onZoomIn,
  onZoomOut,
  onZoomFit,
  onZoomReset,
  onTool,
  onUndo,
  onRedo,
  onSave,
  onGroup,
  onUngroup,
  onDuplicate,
  onExport,
  onNew,
  onOpen,
  onOpenRecent,
  safeArea,
  onToggleSafeArea,
}: Props) {
  return (
    <header className="toolbar">
      <IconButton label={COPY.home} data-testid="home-button" onClick={onHome}>
        <AppIcon size={26} />
      </IconButton>
      <div className="group">
        <IconButton label={COPY.new} data-testid="new-button" onClick={onNew}>
          <FilePlus size={16} strokeWidth={1.75} aria-hidden />
        </IconButton>
        <IconButton label={COPY.open} data-testid="open-button" onClick={onOpen}>
          <FolderOpen size={16} strokeWidth={1.75} aria-hidden />
        </IconButton>
      </div>
      <div className="group">
        {tools.map((item) => {
          const Icon = item.icon;
          return (
            <IconButton
              key={item.id}
              label={item.label}
              shortcut={item.shortcut}
              active={tool === item.id}
              data-testid={`tool-${item.id}`}
              onClick={() => onTool(item.id)}
            >
              <Icon size={16} strokeWidth={1.75} aria-hidden />
            </IconButton>
          );
        })}
      </div>
      <div className="group">
        <IconButton label={COPY.undo} data-testid="undo-button" disabled={!canUndo} onClick={onUndo}>
          <Undo2 size={16} strokeWidth={1.75} aria-hidden />
        </IconButton>
        <IconButton label={COPY.redo} data-testid="redo-button" disabled={!canRedo} onClick={onRedo}>
          <Redo2 size={16} strokeWidth={1.75} aria-hidden />
        </IconButton>
        <IconButton label={COPY.group} data-testid="group-button" onClick={onGroup}>
          <Group size={16} strokeWidth={1.75} aria-hidden />
        </IconButton>
        <IconButton label={COPY.ungroup} data-testid="ungroup-button" onClick={onUngroup}>
          <Ungroup size={16} strokeWidth={1.75} aria-hidden />
        </IconButton>
        <IconButton label={COPY.duplicate} data-testid="duplicate-button" onClick={onDuplicate}>
          <Copy size={16} strokeWidth={1.75} aria-hidden />
        </IconButton>
      </div>
      <div className="group">
        <IconButton label={COPY.save} data-testid="save-button" onClick={onSave}>
          <Save size={16} strokeWidth={1.75} aria-hidden />
        </IconButton>
        <IconButton label={COPY.export} data-testid="export-button" onClick={onExport}>
          <Download size={16} strokeWidth={1.75} aria-hidden />
        </IconButton>
      </div>
      <div className="group">
        <IconButton label={COPY.safeArea} data-testid="safe-area-toggle" active={safeArea} onClick={onToggleSafeArea}>
          <SquareDashed size={16} strokeWidth={1.75} aria-hidden />
        </IconButton>
      </div>
      <div className="group zoom-control">
        <IconButton label={COPY.zoomOut} shortcut={modShortcut(platformModKey(), "-")} data-testid="zoom-out" onClick={onZoomOut}>
          <Minus size={16} strokeWidth={1.75} aria-hidden />
        </IconButton>
        <ZoomMenu zoom={zoom} onFit={onZoomFit} onReset={onZoomReset} />
        <IconButton label={COPY.zoomIn} shortcut={modShortcut(platformModKey(), "=")} data-testid="zoom-in" onClick={onZoomIn}>
          <Plus size={16} strokeWidth={1.75} aria-hidden />
        </IconButton>
      </div>
      <RecentMenu filePath={filePath} recent={recent} onOpenRecent={onOpenRecent} />
    </header>
  );
}

/** Closes a toolbar menu on a press outside it or on Escape (which then does nothing else, such as deselect). */
function useDismiss(open: boolean, root: React.RefObject<HTMLElement | null>, close: () => void) {
  const active = useContext(ActiveEditor);
  useEffect(() => {
    if (!open) return;
    if (!active) return close();
    const onPointer = (event: PointerEvent) => {
      if (root.current && !root.current.contains(event.target as Node)) close();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopImmediatePropagation();
      close();
    };
    window.addEventListener("pointerdown", onPointer);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [active, open, root, close]);
}

function ZoomMenu({ zoom, onFit, onReset }: { zoom: number; onFit: () => void; onReset: () => void }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement | null>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, root, close);
  const choose = (action: () => void) => {
    setOpen(false);
    action();
  };
  return (
    <div className="zoom-menu-root" ref={root}>
      <button
        type="button"
        className="zoom-label"
        data-testid="zoom-label"
        aria-label={COPY.zoom}
        title={COPY.zoom}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        {Math.round(zoom * 100)}%
      </button>
      {open ? (
        <ul className="recent-menu zoom-menu" data-testid="zoom-menu" role="menu">
          <li role="none">
            <button type="button" role="menuitem" data-testid="zoom-menu-fit" autoFocus onClick={() => choose(onFit)}>
              {COPY.zoomFit}
              <kbd>{COPY.shortcuts.zoomFit}</kbd>
            </button>
          </li>
          <li role="none">
            <button type="button" role="menuitem" data-testid="zoom-menu-100" onClick={() => choose(onReset)}>
              {COPY.zoom100}
              <kbd>{COPY.shortcuts.zoom100}</kbd>
            </button>
          </li>
        </ul>
      ) : null}
    </div>
  );
}

function RecentMenu({
  filePath,
  recent,
  onOpenRecent,
}: {
  filePath: string;
  recent: RecentFile[];
  onOpenRecent: (path: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement | null>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, root, close);

  return (
    <div className="file-menu" ref={root}>
      <button
        type="button"
        className="file"
        title={filePath}
        data-testid="file-name"
        data-doc-content
        aria-label={COPY.currentFile}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        {fileNameOf(filePath)}
      </button>
      {open ? (
        <ul className="recent-menu" data-testid="recent-list" role="listbox">
          {recent.length === 0 ? (
            <li className="recent-empty">{COPY.noRecent}</li>
          ) : (
            recent.map((item) => (
              <li key={item.path}>
                <button
                  type="button"
                  className={item.path === filePath ? "active" : ""}
                  title={item.path}
                  data-testid="recent-item"
                  data-recent-path={item.path}
                  data-doc-content
                  onClick={() => {
                    setOpen(false);
                    if (item.path !== filePath) onOpenRecent(item.path);
                  }}
                >
                  {item.name}
                </button>
              </li>
            ))
          )}
        </ul>
      ) : null}
    </div>
  );
}
