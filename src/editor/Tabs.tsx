import { ActiveEditor } from "./activeEditor";
import { createRef, useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { createPortal, flushSync } from "react-dom";
import { ExternalLink, Plus, X } from "lucide-react";
import type { EditorSnapshot, Handoff } from "../core/handoff";
import type { DesignNode } from "../core/types";
import { App } from "./App";
import { fetchRecentFiles, setFileInLocation, type OpenedDocument, type RecentFile } from "./api";
import { COPY } from "./copy";
import { sendHandoff } from "./handoff";

export interface EditorHandle {
  finish: (detach: boolean) => void;
  resume: () => void;
  snapshot: () => Handoff | null;
  stamp: string;
  busy: boolean;
  unsaved: boolean;
  conflict: boolean;
}

interface Summary {
  path: string | null;
  unsaved: boolean;
  conflict: boolean;
}

export interface EditorProps {
  ref: RefObject<EditorHandle | null>;
  frozen: boolean;
  host: HTMLDivElement;
  initialPath: string | null;
  opened?: OpenedDocument;
  restored?: EditorSnapshot;
  dropKey?: string;
  clipboard: RefObject<{ nodes: DesignNode[]; pastes: number } | null>;
  recent: RecentFile[];
  setRecent: (items: RecentFile[]) => void;
  report: (summary: Summary) => void;
  open: (file: OpenedDocument, dropKey?: string) => void;
  focusExisting: (path: string | null, dropKey?: string) => boolean;
}

function newTab(path: string | null = null, opened?: OpenedDocument, restored?: EditorSnapshot, dropKey?: string) {
  const host = document.createElement("div");
  host.className = "editor-host";
  return {
    id: crypto.randomUUID(), host, ref: createRef<EditorHandle>(),
    initialPath: path, opened, restored, dropKey: restored?.dropKey ?? dropKey,
    path, unsaved: false, conflict: false,
  };
}
type Tab = ReturnType<typeof newTab>;

export function Tabs({ restored, file, initialError }: { restored?: EditorSnapshot; file?: string; initialError?: string }) {
  const [tabs, setTabs] = useState(() => [newTab(restored?.filePath ?? file, undefined, restored)]);
  const [activeId, setActiveId] = useState(tabs[0].id);
  const current = tabs.find(t => t.id === activeId)!;
  const [recent, setRecent] = useState<RecentFile[]>([]);
  const [moving, setMoving] = useState<string>();
  const [error, setError] = useState(initialError ?? "");
  const clipboard = useRef<{ nodes: DesignNode[]; pastes: number } | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const preview = new URLSearchParams(location.search).get("preview") === "1";

  // Keep the React trees alive, but isolate duplicate SVG ids, labels and focus in inactive documents.
  useLayoutEffect(() => {
    panel.current!.append(current.host);
    return () => current.host.remove();
  }, [current.host]);
  useEffect(() => {
    setFileInLocation(current.path);
  }, [current.path]);
  useEffect(() => {
    let cancelled = false;
    void fetchRecentFiles().then(items => {
      if (!cancelled) setRecent(previous => previous.length ? previous : items);
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, []);
  const unsaved = tabs.some(tab => tab.unsaved || tab.conflict);
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (unsaved || document.querySelector("[data-draft=true]")) event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsaved]);

  function finish(tab: Tab, detach = false) {
    flushSync(() => {
      const field = document.activeElement;
      if (field instanceof HTMLElement && tab.host.contains(field)) field.blur();
      tab.ref.current?.finish(detach);
    });
  }
  function activate(tab: Tab) {
    if (tab.id !== activeId) finish(current);
    tab.ref.current?.resume();
    setActiveId(tab.id);
    setError("");
  }
  function focusExisting(path: string | null, key?: string) {
    const match = tabs.find(tab => {
      if (path && tab.path === path) return true;
      if (!key || !tab.path) return false;
      return key === tab.dropKey || key === tab.path.split(/[/\\]/).pop() + ":" + tab.ref.current?.stamp;
    });
    if (!match) return false;
    activate(match);
    return true;
  }
  function add(file?: OpenedDocument, key?: string) {
    if (file?.recent) setRecent(file.recent);
    if (file && focusExisting(file.path, key)) return;
    const tab = newTab(file?.path, file, undefined, key);
    const reuse = file && !current.path && current.id !== moving;
    activate(tab);
    setTabs(list => reuse ? list.map(t => t.id === activeId ? tab : t) : [...list, tab]);
  }
  function remove(tab: Tab) {
    const index = tabs.findIndex(t => t.id === tab.id);
    if (index < 0) return;
    if (tabs.length === 1) {
      const blank = newTab();
      flushSync(() => {
        setTabs([blank]);
        setActiveId(blank.id);
      });
      if (window.desktop) void window.desktop.close();
      return;
    }
    setTabs(list => list.filter(t => t.id !== tab.id));
    if (tab.id === activeId) {
      const next = tabs[index + 1] ?? tabs[index - 1];
      next.ref.current?.resume();
      setActiveId(next.id);
    }
  }
  function close(tab: Tab) {
    if (moving) return;
    finish(tab);
    const editor = tab.ref.current;
    if (!editor || editor.busy) return setError(COPY.tabBusy);
    if ((editor.unsaved || editor.conflict) && !window.confirm(editor.conflict ? COPY.conflictLeaveConfirm : COPY.discardTab)) return;
    remove(tab);
  }
  async function detach(tab: Tab) {
    if (moving || tabs.length < 2) return;
    try {
      finish(tab, true);
      const editor = tab.ref.current;
      if (editor?.busy) return setError(COPY.tabBusy);
      const data = editor?.snapshot();
      if (!data) return setError(COPY.detachFailed);
      setError("");
      flushSync(() => setMoving(tab.id));
      const message = await sendHandoff(data);
      if (message) setError(message);
      else latest.current.remove(tab);
    } catch {
      setError(COPY.detachFailed);
    } finally {
      setMoving(undefined);
    }
  }

  // Dialogs, imports and handoffs may complete after the initiating tab has closed.
  const latest = useRef({ remove, add, focusExisting });
  latest.current = { remove, add, focusExisting };
  const keydown = useEffectEvent((event: KeyboardEvent) => {
    if (preview || event.altKey || !(event.ctrlKey || event.metaKey)) return;
    const index = tabs.indexOf(current);
    let target: number | undefined;
    const cycle = event.key === "Tab" && event.ctrlKey;
    if (cycle || (event.shiftKey && ["BracketRight", "BracketLeft"].includes(event.code))) {
      const backwards = cycle ? event.shiftKey : event.code === "BracketLeft";
      target = (index + tabs.length + (backwards ? -1 : 1)) % tabs.length;
    } else if (/^[1-9]$/.test(event.key)) target = event.key === "9" ? tabs.length - 1 : Number(event.key) - 1;
    else if (event.key.toLowerCase() === "w" && !event.shiftKey) target = undefined;
    else return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (moving) return;
    if (target === undefined) close(current);
    else if (tabs[target]) activate(tabs[target]);
  });
  const nativeOpen = useEffectEvent((file: OpenedDocument) => flushSync(() => add(file)));
  const nativeClose = useEffectEvent(() => close(current));
  useEffect(() => {
    window.addEventListener("keydown", keydown, true);
    const dispose = window.desktop?.listen(nativeOpen, nativeClose);
    return () => {
      dispose?.();
      window.removeEventListener("keydown", keydown, true);
    };
  }, []);

  return <div className="editor-window">
    {!preview && <TabBar {...{ tabs, current, activate, close, detach }} add={() => add()} disabled={!!moving} />}
    {error && <button role="alert" className="tab-error" onClick={() => setError("")}><span data-testid="error-text">{error}</span> ×</button>}
    <div className="editor-panel" ref={panel} inert={!!moving}/>
    {tabs.map(tab => createPortal(
      <ActiveEditor.Provider value={tab.id === activeId && !moving}>
        <App ref={tab.ref} host={tab.host} frozen={moving === tab.id}
          initialPath={tab.initialPath} opened={tab.opened} restored={tab.restored} dropKey={tab.dropKey}
          {...{ clipboard, recent, setRecent }}
          focusExisting={(path, key) => latest.current.focusExisting(path, key)}
          open={(file, key) => flushSync(() => latest.current.add(file, key))}
          report={summary => setTabs(list => list.map(t => t.id === tab.id ? { ...t, ...summary, opened: undefined, restored: undefined } : t))} />
      </ActiveEditor.Provider>, tab.host, tab.id))}
  </div>;
}

function TabBar({ tabs, current, activate, close, detach, add, disabled }: {
  tabs: Tab[]; current: Tab; activate: (tab: Tab) => void; close: (tab: Tab) => void;
  detach: (tab: Tab) => void; add: () => void; disabled: boolean;
}) {
  const [menu, setMenu] = useState<{ tab: Tab; x: number; y: number }>();
  const [outside, setOutside] = useState(false);
  const bar = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const canMove = !disabled && tabs.length > 1;
  useLayoutEffect(() => {
    setMenu(undefined);
    const strip = list.current!;
    const selected = strip.querySelector('[data-active="true"]');
    const reveal = () => selected?.scrollIntoView({ block: "nearest", inline: "nearest" });
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(strip);
    return () => observer.disconnect();
  }, [current.id, tabs.length]);
  useEffect(() => {
    if (!menu) return;
    const dismiss = () => setMenu(undefined);
    window.addEventListener("pointerdown", dismiss);
    window.addEventListener("keydown", dismiss);
    return () => {
      window.removeEventListener("pointerdown", dismiss);
      window.removeEventListener("keydown", dismiss);
    };
  }, [menu]);
  function beyond(x: number, y: number) {
    const rect = bar.current!.getBoundingClientRect();
    return Math.max(rect.left - x, x - rect.right, rect.top - y, y - rect.bottom) > 36;
  }
  return <div className="tab-bar" ref={bar} inert={disabled}>
    <div role="tablist" ref={list}>
      {tabs.map(tab => <div className="file-tab" key={tab.id} data-active={tab.id === current.id}
        onContextMenu={event => {
          event.preventDefault();
          setMenu({ tab, x: Math.min(event.clientX, innerWidth - 230), y: event.clientY });
        }}>
        <button role="tab" data-doc-content aria-selected={tab.id === current.id} title={tab.path ?? COPY.startTab}
          onClick={() => activate(tab)}
          onPointerDown={event => {
            if (event.isPrimary && event.button === 0 && canMove) event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerMove={event => {
            if (event.currentTarget.hasPointerCapture(event.pointerId)) setOutside(beyond(event.clientX, event.clientY));
          }}
          onLostPointerCapture={() => setOutside(false)}
          onPointerCancel={() => setOutside(false)}
          onPointerUp={event => {
            if (event.currentTarget.hasPointerCapture(event.pointerId) && beyond(event.clientX, event.clientY)) detach(tab);
          }}>
          {tab.conflict && <strong title={COPY.conflict}>!</strong>}
          <span>{tab.path?.split(/[/\\]/).pop() ?? COPY.startTab}</span>
          {tab.unsaved && <b title={COPY.unsaved}>•</b>}
        </button>
        <button aria-label={COPY.closeTab} title={COPY.closeTab} onClick={() => close(tab)}><X size={13}/></button>
      </div>)}
    </div>
    <button title={COPY.addTab} aria-label={COPY.addTab} onClick={add}><Plus size={17}/></button>
    <button className="detach-tab" title={COPY.detachTab} aria-label={COPY.detachTab} disabled={!canMove} onClick={() => detach(current)}><ExternalLink size={15}/></button>
    {outside && <div className="detach-hint">{COPY.detachTab}</div>}
    {menu && <div role="menu" style={{ left: menu.x, top: menu.y }} onPointerDown={e => e.stopPropagation()}>
      <button role="menuitem" disabled={!canMove} onClick={() => { setMenu(undefined); detach(menu.tab); }}>{COPY.detachTab}</button>
      <button role="menuitem" onClick={() => { setMenu(undefined); close(menu.tab); }}>{COPY.closeTab}</button>
    </div>}
  </div>;
}
