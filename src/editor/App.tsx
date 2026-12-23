import { changedLayers, type Change } from "./changes";
import { ShareSelection } from "./ShareSelection";
import { snapMove, snapTargets, type Guide } from "./guides";
import { StartScreen } from "./StartScreen";
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { mimeForImageKind, sniffImageKind } from "../core/image-kind";
import { DEFAULTS, FILE_EXTENSION } from "../constants";
import { alignNodes, distributeNodes, type AlignTo } from "../core/align";
import {
  addFrame,
  addNodes,
  booleanNodes,
  applyMeasuredText,
  cloneDocument,
  detachInstance,
  deleteFrame,
  deleteNodes,
  duplicateNodes,
  findFrame,
  findNode,
  findNodeLocation,
  firstFrame,
  frameDeltaToLocal,
  framePlacementToRight,
  groupNodes,
  lineFromPoints,
  listFrames,
  nodeInFrameSpace,
  moveByFrameDelta,
  nodeOnFrame,
  pasteNodes,
  renameNode,
  reorderNode,
  resizeFromHandle,
  isTextCorner,
  isTextSide,
  resizeTextWidth,
  scaleTextFromCorner,
  reorderNodes,
  ungroupNode,
  uniqueFrameName,
  setStyle,
  updateFrame,
  updateNodes,
} from "../core/document";
import { DocumentHistory } from "../core/history";
import { DocumentValidationError } from "../core/schema";
import { styleUsage } from "../core/style";
import { collectTextNodes } from "../core/text-layout";
import { frameInnerSvg } from "../core/svg";
import { showsSafeAreaByDefault } from "../core/templates";
import type { AddNodeInput, BooleanOp, DesignDocument, DesignNode, Frame } from "../core/types";
import {
  DiskConflict,
  documentDialog,
  fetchDocument,
  openDroppedDocument,
  fetchRecentFiles,
  fileFromLocation,
  previewVectorizeViaApi,
  putDocument,
  setFileInLocation,
  vectorizeViaApi,
  watchDocument,
  type OpenedDocument,
  type RecentFile,
} from "./api";
import { Canvas, type SelectedItem } from "./Canvas";
import { ContextMenu, isEditableField, resolveContextMenuEvent } from "./ContextMenu";
import {
  contextMenuItems,
  platformModKey,
  type ContextMenuActionId,
  type ContextMenuEntry,
} from "./contextMenuItems";
import {
  canvasHitFromElement,
  editorCursor,
  hoverEquals,
  isResizeHandle,
  lockDocumentCursor,
  unlockDocumentCursor,
  type ActiveInteraction,
  type HoverTarget,
} from "./cursor";
import { ExportDialog } from "./ExportDialog";
import { ReportContext, ScrubContext } from "./fields";
import { RemoteImages } from "./RemoteImages";
import { FrameWarnings } from "./FrameWarnings";
import {
  boxFromPoints,
  hashString,
  PATH_CURVE_THRESHOLD,
  pathVerticesToD,
  type PathVertex,
  type Point,
} from "./geometry";
import { COPY } from "./copy";
import { LayerPanel } from "./LayerPanel";
import { MultiProperties } from "./MultiProperties";
import { PropertyPanel, type VectorizePanelOptions } from "./PropertyPanel";
import {
  DRAG_THRESHOLD,
  PASTE_OFFSET,
  ROTATION_SNAP,
  doubleClickTarget,
  layerClickSelection,
  marqueeHits,
  pickTarget,
  pointInSelection,
  toggleSelection,
  selectionBounds,
  sharedParentGroup,
} from "./selection";
import { StyleSection } from "./StyleSection";
import { TemplatePicker } from "./TemplatePicker";
import { useDocumentFonts, useFontFamilies } from "./useDocumentFonts";
import { useFrameWarnings } from "./useFrameWarnings";
import { Toolbar } from "./Toolbar";

const BOOLEAN_ACTIONS: Partial<Record<ContextMenuActionId, BooleanOp>> = {
  booleanUnion: "union",
  booleanSubtract: "subtract",
  booleanIntersect: "intersect",
  booleanExclude: "exclude",
};

const ALIGN_ACTIONS: Partial<Record<ContextMenuActionId, AlignTo>> = {
  alignLeft: "left",
  alignCenter: "center",
  alignRight: "right",
  alignTop: "top",
  alignMiddle: "middle",
  alignBottom: "bottom",
};

/** What a move, resize, rotate or text-scale drag can change; a drag that changes none adds no undo step. */
const DRAG_FIELDS = ["x", "y", "width", "height", "rotation", "fontSize"] as const;

const NUDGE_KEYS: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

const MIN_ZOOM = 0.1;
const MAX_ZOOM = 8;
/** Provisional (仮): how far Cmd+= and Cmd+- zoom. */
const ZOOM_STEP = 1.25;
/** Space left around the frame by Shift+1 and the selection by Shift+2. */
const FIT_MARGIN = 40;
/** Ctrl+wheel zooms in proportion to deltaY (small pinch steps), up to 10% a step (a mouse wheel notch). */
const WHEEL_ZOOM_PER_DELTA = 0.01;
const WHEEL_ZOOM_MAX = Math.log(1.1);

type View = { zoom: number; pan: Point };

const viewportRect = (frameSurface: HTMLElement | null) => frameSurface?.closest(".viewport")?.getBoundingClientRect();

const clampZoom = (zoom: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));

/** Zoom to `zoom` (clamped) keeping `pointer`, in viewport pixels, over the same spot. */
function zoomAround(view: View, zoom: number, pointer: Point): View {
  const nextZoom = clampZoom(zoom);
  if (nextZoom === view.zoom) return view;
  const ratio = nextZoom / view.zoom;
  return {
    zoom: nextZoom,
    pan: { x: pointer.x - (pointer.x - view.pan.x) * ratio, y: pointer.y - (pointer.y - view.pan.y) * ratio },
  };
}

const ALIGN_KEYS: Record<string, ContextMenuActionId> = {
  KeyA: "alignLeft",
  KeyH: "alignCenter",
  KeyD: "alignRight",
  KeyW: "alignTop",
  KeyV: "alignMiddle",
  KeyS: "alignBottom",
};

export type Tool = "select" | "rect" | "ellipse" | "line" | "path" | "text" | "image";

/** Text being typed on the canvas. selectAll: a new node, so typing replaces the default content. */
export interface EditingText {
  id: string;
  value: string;
  selectAll: boolean;
}

type Interaction =
  | { type: "pan"; start: Point; pan: Point }
  | { type: "draw"; tool: "rect" | "ellipse" | "line"; start: Point; current: Point }
  | {
      type: "move";
      snap?: ReturnType<typeof snapTargets>;
      guides?: Guide[];
      start: Point;
      ids: string[];
      base: DesignDocument;
      /** The axis a Shift-move keeps to, picked when it first passes DRAG_THRESHOLD; cleared when Shift is up. */
      axis: "x" | "y" | null;
      /**
       * A press inside the selection: nothing moves until DRAG_THRESHOLD, and a release before that is a click
       * that selects these ids. null once the press is a drag, or when it selected its node at once.
       */
      click: string[] | null;
    }
  | { type: "marquee"; start: Point; current: Point; additive: boolean }
  | {
      type: "resize";
      handle: string;
      start: Point;
      id: string;
      base: DesignDocument;
    }
  | {
      type: "rotate";
      id: string;
      center: Point;
      startAngle: number;
      startRotation: number;
      base: DesignDocument;
    }
  | { type: "path-drag"; index: number };

export function App() {
  const preview = new URLSearchParams(window.location.search).get("preview") === "1";
  const [previews, setPreviews] = useState<ReadonlyMap<string, string>>(() => new Map());
  const [previewSession, setPreviewSession] = useState(0);
  const [filePath, setFilePath] = useState<string | null>(fileFromLocation());
  const [history, setHistory] = useState<DocumentHistory | null>(null);
  const [doc, setDoc] = useState<DesignDocument | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [selectedFrameId, setSelectedFrameId] = useState<string | null>(null);
  const [tool, setTool] = useState<Tool>("select");
  const [view, setView] = useState({ zoom: 1, pan: { x: 80, y: 80 } });
  const { zoom, pan } = view;
  const [dirty, setDirty] = useState(false);
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string>(COPY.ready);
  const [exportOpen, setExportOpen] = useState(false);
  const [templatePickerOpen, setTemplatePickerOpen] = useState(false);
  const [safeAreaChoice, setSafeAreaChoice] = useState<boolean | null>(null);
  const [exportTarget, setExportTarget] = useState<"frame" | "selection">("frame");
  const [vectorizing, setVectorizing] = useState(false);
  const [vectorizeOpts, setVectorizeOpts] = useState<VectorizePanelOptions | null>(null);
  const [vectorizePreviewing, setVectorizePreviewing] = useState(true);
  const [vectorizeStats, setVectorizeStats] = useState<{ paths: number; subpaths: number; chars: number } | null>(
    null,
  );
  const [vectorizePreview, setVectorizePreview] = useState<{
    node: DesignNode;
    ancestors: DesignNode[];
    layers: Array<{ fill: string; d: string }>;
  } | null>(null);
  const [spaceDown, setSpaceDown] = useState(false);
  const [pathVertices, setPathVertices] = useState<PathVertex[]>([]);
  const [editingText, setEditingTextState] = useState<EditingText | null>(null);
  // Read by every way an edit ends (pointerdown, selection change, Escape, blur), so it commits once.
  const editingTextRef = useRef<EditingText | null>(null);
  const setEditingText = useCallback((next: EditingText | null) => {
    editingTextRef.current = next;
    setEditingTextState(next);
  }, []);
  const [conflict, setConflict] = useState(false);
  const conflictRef = useRef(conflict);
  conflictRef.current = conflict;
  const [snapping, setSnapping] = useState(true);
  const [home, setHome] = useState(false);
  const [recent, setRecent] = useState<RecentFile[]>([]);
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    selectedIds: string[];
    items: ContextMenuEntry[];
  } | null>(null);
  const [hover, setHover] = useState<HoverTarget>({ type: "empty" });
  const [activeInteraction, setActiveInteraction] = useState<ActiveInteraction | null>(null);
  const interaction = useRef<Interaction | null>(null);
  const fitted = useRef<{ minX: number; minY: number; maxX: number; maxY: number } | null>(null);
  const frameEl = useRef<HTMLDivElement | null>(null);
  const lastWritten = useRef<string>("");
  const diskStamp = useRef<string | undefined>(undefined);
  const skipWatch = useRef(false);
  const [connected, setConnected] = useState(false);
  const [changes, setChanges] = useState<Change[]>([]);
  const [changeIndex, setChangeIndex] = useState(0);
  const changedIds = useMemo(() => new Set(changes.filter(c => c.kind !== "Removed").map(c => c.id)), [changes]);
  const imageInput = useRef<HTMLInputElement | null>(null);
  const pendingImagePoint = useRef<Point | null>(null);
  const docRef = useRef<DesignDocument | null>(null);
  const historyRef = useRef<DocumentHistory | null>(null);
  const selectedRef = useRef<string[]>([]);
  const selectedFrameIdRef = useRef<string | null>(null);
  const pathRef = useRef<PathVertex[]>([]);
  /** Cmd+C copies, kept in the app (not the system clipboard); `pastes` adds up the paste offset. */
  const clipboard = useRef<{ nodes: DesignNode[]; pastes: number } | null>(null);
  const skipLoad = useRef<string | null>(null);
  const [, setTick] = useState(0);
  docRef.current = doc;
  historyRef.current = history;
  /** The document when a number label drag began; edits until it ends are a preview. */
  const scrubBase = useRef<DesignDocument | null>(null);
  selectedRef.current = selectedIds;
  /** The layer panel's Shift+click range starts here (see layerClickSelection). */
  const layerAnchor = useRef<{ id: string | null; selection: string[] | null }>({ id: null, selection: null });
  selectedFrameIdRef.current = selectedFrameId;
  pathRef.current = pathVertices;

  const frame = doc
    ? (selectedFrameId ? findFrame(doc, selectedFrameId) : undefined) ?? firstFrame(doc)
    : null;
  const frames = doc ? listFrames(doc).map((item) => item.frame) : [];
  const warnings = useFrameWarnings(filePath, frame?.id ?? null, doc, dirty);
  useDocumentFonts(filePath);
  const fontFamilies = useFontFamilies(filePath);
  // The document's own choices first, then what export can draw. Keyed on the used names, so a drag (a new
  // document on every move) keeps the same list.
  const usedFonts = doc
    ? JSON.stringify([...new Set(listFrames(doc).flatMap(({ frame: item }) => collectTextNodes(item.children)).map((node) => node.fontFamily))])
    : "[]";
  const fontOptions = useMemo(
    () => [...new Set([...(JSON.parse(usedFonts) as string[]), ...fontFamilies])],
    [usedFonts, fontFamilies],
  );
  const selectedItems: SelectedItem[] = useMemo(() => {
    if (!doc) return [];
    return selectedIds.flatMap((id) => {
      const location = findNodeLocation(doc, id);
      if (!location) return [];
      return [{ node: location.node, ancestors: location.ancestors }];
    });
  }, [doc, selectedIds]);

  const onVectorizeOptions = useCallback((options: VectorizePanelOptions) => {
    setVectorizePreviewing(true);
    setVectorizeOpts(options);
  }, []);

  const single = selectedItems.length === 1 ? selectedItems[0]! : null;
  /** The groups the selected nodes sit in: a canvas click picks at that level (see pickTarget). */
  const selectionScopes = useMemo(
    () => new Set(selectedItems.flatMap((item) => item.ancestors.at(-1)?.id ?? [])),
    [selectedItems],
  );

  const vectorizeTarget = single?.node.type === "image" ? single : null;
  const vectorizeTargetRef = useRef(vectorizeTarget);
  vectorizeTargetRef.current = vectorizeTarget;
  // Tracing is expensive on the server: rerun it only when the traced pixels or the node size change,
  // not on every document edit. Moving or rotating the image reuses the layers (see the Canvas prop).
  const vectorizeTargetKey = vectorizeTarget
    ? JSON.stringify([
        vectorizeTarget.node.id,
        (vectorizeTarget.node as { src: string }).src,
        vectorizeTarget.node.width,
        vectorizeTarget.node.height,
      ])
    : "";

  useEffect(() => {
    const item = vectorizeTargetRef.current;
    if (!filePath || item?.node.type !== "image" || !vectorizeOpts || !vectorizePreviewing) {
      setVectorizePreview(null);
      if (item?.node.type !== "image") setVectorizeStats(null);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void previewVectorizeViaApi({ path: filePath, id: item.node.id, ...vectorizeOpts })
        .then((result) => {
          if (cancelled) return;
          setVectorizeStats(result.stats);
          setVectorizePreview({ node: item.node, ancestors: item.ancestors, layers: result.layers });
        })
        .catch((err: unknown) => {
          if (cancelled) return;
          setVectorizePreview(null);
          setError(err instanceof Error ? err.message : COPY.vectorizeFailed);
        });
    }, 160);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [filePath, vectorizeTargetKey, vectorizeOpts, vectorizePreviewing]);

  const fingerprint = (value: DesignDocument) => hashString(JSON.stringify(value));

  const applyOpened = useCallback((result: OpenedDocument, resetHistory = true) => {
    diskStamp.current = result.stamp;
    setChanges([]);
    lastWritten.current = fingerprint(result.document);
    setHome(false);
    skipLoad.current = result.path;
    setDoc(result.document);
    setPreviewSession(value => value + 1);
    setPreviews(new Map());
    setFilePath(result.path);
    setFileInLocation(result.path);
    setSelectedIds([]);
    setPathVertices([]);
    setEditingText(null);
    setContextMenu(null);
    setSelectedFrameId(listFrames(result.document)[0]?.frame.id ?? null);
    if (resetHistory) setHistory(new DocumentHistory(result.document));
    setDirty(false);
    setConflict(false);
    setError(null);
    setStatus(COPY.loaded);
    fitted.current = null;
    setView({ zoom: 1, pan: { x: 80, y: 80 } });
    if (result.recent) setRecent(result.recent);
  }, [setEditingText]);

  const load = useCallback(async (path: string, resetHistory = true) => {
    const result = await fetchDocument(path);
    applyOpened(result, resetHistory);
  }, [applyOpened]);

  useEffect(() => {
    void fetchRecentFiles()
      .then(setRecent)
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!filePath) return;
    if (skipLoad.current === filePath) {
      skipLoad.current = null;
      return;
    }
    void load(filePath).catch((err: Error) => {
      setError(err.message);
      setDoc(null);
      setHistory(null);
    });
  }, [filePath, load]);

  useEffect(() => {
    if (!filePath) return;
    setConnected(false);
    let version = 0;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const refresh = async () => {
      const token = ++version;
      clearTimeout(retry);
      const busy = () => skipWatch.current || interaction.current || scrubBase.current;
      if (busy()) {
        retry = setTimeout(refresh, 120);
        return;
      }
      const previous = diskStamp.current;
      try {
        const result = await fetchDocument(filePath, true);
        if (version !== token) return;
        if (busy() || previous !== diskStamp.current) {
          retry = setTimeout(refresh, 120);
          return;
        }
        const current = docRef.current;
        if (!current || (result.stamp ? result.stamp === previous : fingerprint(result.document) === lastWritten.current)) return;
        if (dirtyRef.current || editingTextRef.current || document.querySelector("[data-draft=true]")) {
          conflictRef.current = true;
          setConflict(true);
          return;
        }
        diskStamp.current = result.stamp;
        lastWritten.current = fingerprint(result.document);
        setChanges(changedLayers(current, result.document));
        setChangeIndex(0);
        historyRef.current?.commit(result.document);
        setDoc(result.document);
        setSelectedIds(ids => {
          const kept = ids.filter(id => findNode(result.document, id));
          return kept.length === ids.length ? ids : kept;
        });
        setSelectedFrameId(id => id && findFrame(result.document, id) ? id : listFrames(result.document)[0]?.frame.id ?? null);
        setStatus(COPY.reloadedExternal);
      } catch (err) {
        if (version === token) setError(err instanceof Error ? err.message : String(err));
      }
    };
    const close = watchDocument(filePath, refresh, setConnected);
    return () => { version++; clearTimeout(retry); close(); };
  }, [filePath]);

  /** `overwrite`: write over a file that changed on disk ("Keep mine"); otherwise a conflict blocks the save. */
  const save = useCallback(
    async (next = doc, { overwrite = false } = {}): Promise<boolean> => {
      if (!filePath || !next) return true;
      if (conflictRef.current && !overwrite) {
        setError(COPY.conflictSaveBlocked);
        return false;
      }
      if (skipWatch.current) return false;
      setSaving(true);
      try {
        skipWatch.current = true;
        const { measured, stamp } = await putDocument(filePath, next, overwrite ? undefined : diskStamp.current);
        diskStamp.current = stamp;
        const withSizes = applyMeasuredText(next, measured);
        lastWritten.current = fingerprint(withSizes);
        if (withSizes !== next) {
          // Same edit, now with resvg's text box: update in place so undo history is unchanged.
          setDoc((current) => (current ? applyMeasuredText(current, measured) : current));
        }
        if (docRef.current === next) setDirty(false);
        if (overwrite) setConflict(false);
        setStatus(COPY.saved);
        setError(null);
        return true;
      } catch (err) {
        if (err instanceof DiskConflict) setConflict(true);
        setError(err instanceof Error ? err.message : COPY.saveFailed);
        return false;
      } finally {
        setSaving(false);
        skipWatch.current = false;
      }
    },
    [doc, filePath],
  );

  /** Before leaving this file: save what is pending, or during a conflict ask before dropping it. */
  const flushPending = useCallback(async (): Promise<boolean> => {
    if (conflict) return window.confirm(COPY.conflictLeaveConfirm);
    if (skipWatch.current) return false;
    if (!filePath || !doc || !dirty) return true;
    return save(doc);
  }, [conflict, dirty, doc, filePath, save]);

  const closeTemplatePicker = useCallback(() => setTemplatePickerOpen(false), []);

  const runDocumentDialog = useCallback(
    async (action: "open" | { template: string } | { recent: string }) => {
      if (!(await flushPending())) return;
      try {
        const result =
          action === "open"
            ? await documentDialog("open", filePath ?? undefined)
            : "template" in action
              ? await documentDialog("new", filePath ?? undefined, action.template)
              : await documentDialog("open-recent", action.recent);
        if (result.status === "cancel") return;
        if (result.status === "unsupported") {
          setError(COPY.needFileDialog);
          return;
        }
        applyOpened(result);
      } catch (err) {
        setError(err instanceof Error ? err.message : COPY.loadFailed);
      }
    },
    [applyOpened, filePath, flushPending],
  );

  useEffect(() => {
    if (!dirty || !doc || conflict || saving) return;
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      const active = document.activeElement;
      // A drag on the canvas or a number label shows a preview that is not an edit yet.
      const dragging = interaction.current !== null || scrubBase.current !== null;
      if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement || dragging) {
        timer = setTimeout(tick, DEFAULTS.autosaveMs);
        return;
      }
      void save(doc);
    };
    timer = setTimeout(tick, DEFAULTS.autosaveMs);
    return () => clearTimeout(timer);
  }, [dirty, doc, save, conflict, saving]);

  // Autosave waits while a field has focus, and a closed tab loses what it has not saved.
  const unsaved = dirty || editingText !== null || saving;
  useEffect(() => {
    const name = filePath?.split(/[/\\]/).pop();
    document.title = name && !home ? `${unsaved ? "• " : ""}${name} — Local Design` : "Local Design";
  }, [filePath, home, unsaved]);
  useEffect(() => {
    if (!unsaved) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsaved]);

  const commit = (next: DesignDocument) => {
    // Handlers that run after a commit in the same event (pointerdown after a text commit) read the new document.
    docRef.current = next;
    const currentHistory = historyRef.current;
    // A label drag previews each value; it reaches the history once, when it ends.
    if (!currentHistory || scrubBase.current) {
      setDoc(next);
      return;
    }
    currentHistory.commit(next);
    setDoc(next);
    setDirty(true);
  };

  /** Number label drags: edits between begin and end are a preview, kept as one undo step (or put back). */
  const scrub = {
    begin() {
      scrubBase.current = docRef.current;
    },
    end(keep: boolean) {
      const base = scrubBase.current;
      scrubBase.current = null;
      const current = docRef.current;
      if (!base || !current || current === base) return;
      if (keep) commit(current);
      else {
        docRef.current = base;
        setDoc(base);
      }
    },
  };

  /** Move the selection so its bounds start at `value` on one axis (the multi-selection X and Y fields). */
  const moveSelectionTo = (axis: "x" | "y", value: number) => {
    const current = docRef.current;
    if (!current) return;
    const ids = selectedRef.current;
    const bounds = selectionBounds(ids.flatMap((id) => findNodeLocation(current, id) ?? []));
    const delta = bounds ? value - (axis === "x" ? bounds.minX : bounds.minY) : 0;
    if (!delta) return;
    commitOrReport(() => moveByFrameDelta(current, ids, axis === "x" ? delta : 0, axis === "y" ? delta : 0));
  };

  /** Commit an edit that can be rejected (a value the schema refuses, a bad token name) and show why. */
  const commitOrReport = (edit: () => DesignDocument) => {
    try {
      commit(edit());
      setError(null);
    } catch (err) {
      setError(
        err instanceof DocumentValidationError
          ? err.issues.map((issue) => issue.slice(issue.indexOf(": ") + 2)).join("; ")
          : err instanceof Error
            ? err.message
            : String(err),
      );
    }
  };

  /** End text editing, keeping what was typed. */
  const commitTextEdit = () => {
    const editing = editingTextRef.current;
    if (!editing) return;
    setEditingText(null);
    const current = docRef.current;
    const node = current ? findNode(current, editing.id) : undefined;
    if (!current || node?.type !== "text" || node.content === editing.value) return;
    commit(updateNodes(current, [{ id: editing.id, patch: { content: editing.value } }]));
  };
  const commitTextEditRef = useRef(commitTextEdit);
  commitTextEditRef.current = commitTextEdit;

  useEffect(() => {
    const editing = editingTextRef.current;
    if (editing && !selectedIds.includes(editing.id)) commitTextEditRef.current();
  }, [selectedIds]);

  const runContextMenuAction = (id: ContextMenuActionId, ids: string[]) => {
    const current = docRef.current;
    const currentHistory = historyRef.current;
    if (!current || !currentHistory) return;
    const align = ALIGN_ACTIONS[id];
    if (align || id === "distributeHorizontal" || id === "distributeVertical") {
      try {
        commit(
          align
            ? alignNodes(current, ids, align)
            : distributeNodes(current, ids, id === "distributeHorizontal" ? "horizontal" : "vertical"),
        );
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
      return;
    }
    const patchEach = (patch: (node: DesignNode) => Partial<DesignNode>) =>
      commit(
        updateNodes(
          current,
          ids.flatMap((nodeId) => {
            const node = findNode(current, nodeId);
            return node ? [{ id: nodeId, patch: patch(node) }] : [];
          }),
        ),
      );
    const booleanOp = BOOLEAN_ACTIONS[id];
    if (booleanOp) {
      try {
        const { document, node } = booleanNodes(current, ids, booleanOp);
        commit(document);
        setSelectedIds([node.id]);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
      return;
    }
    switch (id) {
      case "undo":
      case "redo":
        setDoc(cloneDocument(id === "undo" ? currentHistory.undo() : currentHistory.redo()));
        setDirty(true);
        return;
      case "duplicate": {
        const { document, nodes } = duplicateNodes(current, ids);
        commit(document);
        setSelectedIds(nodes.map((node) => node.id));
        return;
      }
      case "group":
        commitOrReport(() => {
          const { document, group } = groupNodes(current, ids);
          setSelectedIds([group.id]);
          return document;
        });
        return;
      case "ungroup": {
        let next = current;
        for (const nodeId of ids) {
          if (findNode(next, nodeId)?.type === "group") next = ungroupNode(next, nodeId);
        }
        if (next !== current) commit(next);
        return;
      }
      case "bringForward":
      case "sendBackward":
        commit(reorderNodes(current, ids, { to: id === "bringForward" ? "forward" : "backward" }));
        return;
      case "flipHorizontal":
        patchEach((node) => ({ scaleX: -(node.scaleX ?? 1) }));
        return;
      case "flipVertical":
        patchEach((node) => ({ scaleY: -(node.scaleY ?? 1) }));
        return;
      case "vectorize":
        setVectorizePreviewing(true);
        requestAnimationFrame(() => document.getElementById("prop-vectorize-colors")?.focus());
        return;
      case "hide":
      case "show":
        patchEach(() => ({ visible: id === "show" }));
        return;
      case "lock":
      case "unlock":
        patchEach(() => ({ locked: id === "lock" }));
        return;
      case "delete":
        commit(deleteNodes(current, ids));
        setSelectedIds([]);
        return;
      case "export":
        setExportTarget(ids.length > 0 ? "selection" : "frame");
        setExportOpen(true);
        return;
    }
  };
  const runContextMenuActionRef = useRef(runContextMenuAction);
  runContextMenuActionRef.current = runContextMenuAction;

  const onWorkspaceContextMenu = (event: React.MouseEvent) => {
    const resolved = resolveContextMenuEvent(event.target);
    if (resolved.kind === "native") return;
    event.preventDefault();
    event.stopPropagation();
    let nextSelected = selectedRef.current;
    // On the canvas, the node a click would pick; in the layer panel, the row's node.
    const onCanvas = event.target instanceof Element && event.target.closest("[data-testid='canvas-viewport']");
    const nodeId =
      resolved.nodeId && onCanvas && docRef.current
        ? pickTarget(docRef.current, resolved.nodeId, selectionScopes, false)
        : resolved.nodeId;
    if (nodeId) {
      if (!nextSelected.includes(nodeId)) nextSelected = [nodeId];
    } else {
      nextSelected = [];
    }
    setSelectedIds(nextSelected);
    if (!doc || !history) return;
    setContextMenu({
      x: event.clientX,
      y: event.clientY,
      selectedIds: nextSelected,
      items: contextMenuItems({
        document: doc,
        selectedIds: nextSelected,
        canUndo: history.canUndo,
        canRedo: history.canRedo,
        modKey: platformModKey(),
      }),
    });
  };

  const cursor = editorCursor({ tool, spaceDown, hover, interaction: activeInteraction });

  const resolveHover = (target: EventTarget | null): HoverTarget => {
    const hit = canvasHitFromElement(target);
    const current = docRef.current;
    if (hit.kind === "handle") {
      const location = hit.nodeId && current ? findNodeLocation(current, hit.nodeId) : undefined;
      const rotation = location ? nodeInFrameSpace(location.node, location.ancestors).rotation : 0;
      const locked = location?.node.locked ?? false;
      if (hit.handle === "rotate") return { type: "rotate", rotation, locked };
      if (isResizeHandle(hit.handle)) return { type: "resize", handle: hit.handle, rotation, locked };
      return { type: "empty" };
    }
    if (hit.kind === "path-anchor") {
      return {
        type: "path-anchor",
        index: hit.index,
        closePath: hit.index === 0 && pathRef.current.length >= 3,
      };
    }
    if (hit.kind === "node") {
      const node = current ? findNode(current, pickTarget(current, hit.nodeId, selectionScopes, false)) : undefined;
      return { type: "node", locked: node?.locked ?? false };
    }
    return { type: "empty" };
  };

  const syncHover = (target: EventTarget | null) => {
    const next = resolveHover(target);
    setHover((prev) => (hoverEquals(prev, next) ? prev : next));
  };

  const beginInteraction = (next: Interaction, cursorState: ActiveInteraction) => {
    interaction.current = next;
    setActiveInteraction(cursorState);
  };

  const endInteraction = () => {
    interaction.current = null;
    setActiveInteraction(null);
  };

  useEffect(() => {
    if (!activeInteraction) return;
    lockDocumentCursor(cursor);
    return unlockDocumentCursor;
  }, [activeInteraction, cursor]);

  /** Zoom keeping the middle of the canvas in place. */
  const zoomCanvas = useCallback((zoomOf: (zoom: number) => number) => {
    const rect = viewportRect(frameEl.current);
    if (!rect) return;
    fitted.current = null;
    setView((prev) => zoomAround(prev, zoomOf(prev.zoom), { x: rect.width / 2, y: rect.height / 2 }));
  }, []);
  const zoomIn = useCallback(() => zoomCanvas((value) => value * ZOOM_STEP), [zoomCanvas]);
  const zoomOut = useCallback(() => zoomCanvas((value) => value / ZOOM_STEP), [zoomCanvas]);
  const zoomReset = useCallback(() => zoomCanvas(() => 1), [zoomCanvas]);

  /** Fit a box, in frame coordinates, in the canvas. */
  const fitBox = useCallback((box: { minX: number; minY: number; maxX: number; maxY: number }) => {
    const rect = viewportRect(frameEl.current);
    if (!rect) return;
    fitted.current = box;
    const width = Math.max(1, box.maxX - box.minX);
    const height = Math.max(1, box.maxY - box.minY);
    const nextZoom = clampZoom(Math.min((rect.width - 2 * FIT_MARGIN) / width, (rect.height - 2 * FIT_MARGIN) / height));
    setView({
      zoom: nextZoom,
      pan: {
        x: rect.width / 2 - ((box.minX + box.maxX) / 2) * nextZoom,
        y: rect.height / 2 - ((box.minY + box.maxY) / 2) * nextZoom,
      },
    });
  }, []);

  useEffect(() => {
    const refit = () => { if (fitted.current) fitBox(fitted.current); };
    window.addEventListener("resize", refit);
    return () => window.removeEventListener("resize", refit);
  }, [fitBox]);

  const fitFrame = useCallback(
    (target: Frame) => fitBox({ minX: 0, minY: 0, maxX: target.width, maxY: target.height }),
    [fitBox],
  );

  const fitSelection = useCallback(() => {
    const current = docRef.current;
    const bounds = current
      ? selectionBounds(selectedRef.current.flatMap((id) => findNodeLocation(current, id) ?? []))
      : null;
    if (bounds) fitBox(bounds);
  }, [fitBox]);

  const applyToolShortcut = useCallback((event: KeyboardEvent) => {
    if (document.querySelector(".modal-backdrop") || isEditableField(event.target)) return;
    const meta = event.metaKey || event.ctrlKey;
    const current = docRef.current;
    const currentHistory = historyRef.current;
    const selected = selectedRef.current;
    const points = pathRef.current;
    const activeFrame = current
      ? ((selectedFrameIdRef.current ? findFrame(current, selectedFrameIdRef.current) : undefined) ?? firstFrame(current))
      : undefined;
    if (home && event.key === "Escape") setHome(false);
    if ((home || !current) && !(meta && ["o", "n"].includes(event.key.toLowerCase()))) return;
    if (meta && event.key.toLowerCase() === "s") {
      event.preventDefault();
      void save();
      return;
    }
    // Figma's align keys. event.code because Option changes event.key on macOS.
    const alignKey = event.altKey && !meta ? ALIGN_KEYS[event.code] : undefined;
    if (alignKey && current && selected.length > 0) {
      event.preventDefault();
      const action: ContextMenuActionId | undefined = event.shiftKey
        ? event.code === "KeyH"
          ? "distributeHorizontal"
          : event.code === "KeyV"
            ? "distributeVertical"
            : undefined
        : alignKey;
      if (action) runContextMenuActionRef.current(action, selected);
      return;
    }
    if (meta && event.key.toLowerCase() === "n") {
      event.preventDefault();
      setTemplatePickerOpen(true);
      return;
    }
    if (meta && event.key.toLowerCase() === "o") {
      event.preventDefault();
      void runDocumentDialog("open");
      return;
    }
    // Redo is Cmd+Shift+Z, or Ctrl+Y as on Windows.
    if (meta && (event.key.toLowerCase() === "z" || event.key.toLowerCase() === "y")) {
      event.preventDefault();
      if (!currentHistory) return;
      setChanges([]);
      const next = event.shiftKey || event.key.toLowerCase() === "y" ? currentHistory.redo() : currentHistory.undo();
      setDoc(cloneDocument(next));
      setDirty(true);
      return;
    }
    if (meta && event.key.toLowerCase() === "a") {
      event.preventDefault();
      const selectable = activeFrame?.children.filter((node) => node.visible && !node.locked) ?? [];
      setSelectedIds(selectable.map((node) => node.id));
      return;
    }
    // Figma's zoom keys. event.key covers layouts where "=" and "+" sit elsewhere (JIS); event.code covers Shift
    // changing event.key ("!", ")").
    const zoomInKey = event.key === "=" || event.key === "+" || event.code === "Equal";
    if (meta && (zoomInKey || event.key === "-" || event.code === "Minus")) {
      event.preventDefault();
      if (zoomInKey) zoomIn();
      else zoomOut();
      return;
    }
    if (event.shiftKey && !meta && !event.altKey && /^Digit[012]$/.test(event.code)) {
      event.preventDefault();
      if (event.code === "Digit0") zoomReset();
      else if (event.code === "Digit2") fitSelection();
      else if (activeFrame) fitFrame(activeFrame);
      return;
    }
    const nudge = meta || event.altKey ? undefined : NUDGE_KEYS[event.key];
    if (nudge && current && selected.length > 0) {
      event.preventDefault();
      const step = event.shiftKey ? 10 : 1;
      const unlocked = selected.filter((id) => findNode(current, id)?.locked === false);
      if (unlocked.length > 0) commit(moveByFrameDelta(current, unlocked, nudge[0] * step, nudge[1] * step));
      return;
    }
    if (meta && event.key.toLowerCase() === "d") {
      event.preventDefault();
      if (!current || selected.length === 0) return;
      const { document, nodes } = duplicateNodes(current, selected);
      commit(document);
      setSelectedIds(nodes.map((node) => node.id));
      return;
    }
    if (meta && event.key.toLowerCase() === "c") {
      if (!current || selected.length === 0) return;
      event.preventDefault();
      const nodes = selected.flatMap((id) => {
        const location = findNodeLocation(current, id);
        // A node inside another selected node comes along with it.
        if (!location || location.ancestors.some((ancestor) => selected.includes(ancestor.id))) return [];
        return [structuredClone(nodeOnFrame(location.node, location.ancestors))];
      });
      clipboard.current = { nodes, pastes: 0 };
      return;
    }
    if (meta && event.key.toLowerCase() === "v") {
      const clip = clipboard.current;
      if (!clip || !current || !activeFrame) return;
      event.preventDefault();
      clip.pastes += 1;
      const { document, nodes } = pasteNodes(current, clip.nodes, activeFrame.id, PASTE_OFFSET * clip.pastes);
      commit(document);
      setSelectedIds(nodes.map((node) => node.id));
      return;
    }
    if (meta && event.key.toLowerCase() === "g") {
      event.preventDefault();
      if (selected.length) runContextMenuActionRef.current(event.shiftKey ? "ungroup" : "group", selected);
      return;
    }
    if (event.key === " ") {
      setSpaceDown(true);
    }
    if (event.key === "Delete" || event.key === "Backspace") {
      if (!current || selected.length === 0) return;
      commit(deleteNodes(current, selected));
      setSelectedIds([]);
    }
    if (event.key === "Enter" && points.length >= 2 && current && activeFrame) {
      const built = buildPath(current, points, activeFrame.id);
      commit(built.document);
      setSelectedIds(built.nodes.map((node) => node.id));
      setPathVertices([]);
      setTool("select");
    }
    if (event.key === "Escape") {
      // A drag in progress is dropped first, as if it never started.
      const dragging = interaction.current;
      if (dragging) {
        interaction.current = null;
        setActiveInteraction(null);
        if ("base" in dragging) setDoc(dragging.base);
        return;
      }
      // Escape ends a path or a text edit first, then leaves the group the selection is in, then clears it.
      if (points.length === 0 && !editingTextRef.current) {
        const parent = current ? sharedParentGroup(current, selected) : null;
        setSelectedIds(parent ? [parent] : []);
      }
      setPathVertices([]);
      commitTextEditRef.current();
      setTool("select");
    }
    const map: Record<string, Tool> = { v: "select", r: "rect", o: "ellipse", l: "line", p: "path", t: "text" };
    const nextTool = map[event.key.toLowerCase()];
    if (nextTool && !meta) setTool(nextTool);
  }, [home, fitFrame, fitSelection, runDocumentDialog, save, zoomIn, zoomOut, zoomReset]);

  useEffect(() => {
    const up = (event: KeyboardEvent) => {
      if (event.key === " ") setSpaceDown(false);
    };
    window.addEventListener("keydown", applyToolShortcut);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", applyToolShortcut);
      window.removeEventListener("keyup", up);
    };
  }, [applyToolShortcut]);

  const pointFromEvent = (event: { clientX: number; clientY: number }): Point | null => {
    if (!frameEl.current) return null;
    return {
      x: (event.clientX - frameEl.current.getBoundingClientRect().left) / zoom,
      y: (event.clientY - frameEl.current.getBoundingClientRect().top) / zoom,
    };
  };

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button === 2 || !frame) return;
    commitTextEdit();
    const doc = docRef.current;
    if (!doc) return;
    (event.currentTarget as HTMLDivElement).setPointerCapture(event.pointerId);
    syncHover(event.target);
    const point = pointFromEvent(event);
    if (!point) return;
    if (spaceDown || event.button === 1) {
      fitted.current = null;
      beginInteraction({ type: "pan", start: { x: event.clientX, y: event.clientY }, pan }, { type: "pan" });
      return;
    }
    const hit = canvasHitFromElement(event.target);
    if (tool === "select" && hit.kind === "handle") {
      const id = hit.nodeId;
      const handleId = hit.handle;
      const location = id ? findNodeLocation(doc, id) : undefined;
      const node = location?.node;
      if (!id || !handleId || !node || node.locked) return;
      const placed = nodeInFrameSpace(node, location?.ancestors ?? []);
      if (handleId === "rotate") {
        const center = { x: placed.centerX, y: placed.centerY };
        beginInteraction(
          {
            type: "rotate",
            id,
            center,
            startAngle: Math.atan2(point.y - center.y, point.x - center.x),
            startRotation: node.rotation,
            base: doc,
          },
          { type: "rotate", rotation: placed.rotation },
        );
        return;
      }
      if (!isResizeHandle(handleId)) return;
      beginInteraction(
        {
          type: "resize",
          handle: handleId,
          start: point,
          id,
          base: doc,
        },
        { type: "resize", handle: handleId, rotation: placed.rotation },
      );
      return;
    }
    if (tool === "rect" || tool === "ellipse" || tool === "line") {
      beginInteraction({ type: "draw", tool, start: point, current: point }, { type: "draw" });
      return;
    }
    if (tool === "path") {
      const closesPath = hit.kind === "path-anchor" && hit.index === 0 && pathVertices.length >= 3;
      if (hit.kind === "path-anchor" && !closesPath) {
        beginInteraction({ type: "path-drag", index: hit.index }, { type: "path-drag" });
        return;
      }
      if (closesPath || (event.detail === 2 && pathVertices.length >= 2)) {
        const built = buildPath(doc, pathVertices, frame.id);
        commit(built.document);
        setSelectedIds(built.nodes.map((node) => node.id));
        setPathVertices([]);
        setTool("select");
        return;
      }
      const next = [...pathVertices, { x: point.x, y: point.y, handleOut: null }];
      setPathVertices(next);
      beginInteraction({ type: "path-drag", index: next.length - 1 }, { type: "path-drag" });
      return;
    }
    if (tool === "text") {
      const { document, nodes } = addNodes(doc, [
        { type: "text", x: point.x, y: point.y, width: 160, height: 24, content: DEFAULTS.textContent },
      ], frame.id);
      commit(document);
      setSelectedIds([nodes[0].id]);
      setEditingText({ id: nodes[0].id, value: DEFAULTS.textContent, selectAll: true });
      setTool("select");
      return;
    }
    if (tool === "image") {
      pendingImagePoint.current = point;
      imageInput.current?.click();
      return;
    }
    const id = hit.kind === "node" ? pickTarget(doc, hit.nodeId, selectionScopes, event.metaKey || event.ctrlKey) : null;
    const locked = id !== null && findNode(doc, id)?.locked === true;
    const unlocked = (ids: string[]) => ids.filter((selectedId) => findNode(doc, selectedId)?.locked === false);
    // A press inside the selection keeps it, so a node behind another, a group's child or a multi-selection can be
    // dragged; the node under the pointer is picked only if the press ends as a click.
    if (pointInSelection(selectedItems, point)) {
      const click = !id ? [] : locked ? selectedIds : event.shiftKey ? toggleSelection(selectedIds, id) : [id];
      beginInteraction(
        { type: "move", start: point, ids: unlocked(selectedIds), base: doc, axis: null, click },
        { type: "move" },
      );
      return;
    }
    if (id) {
      if (locked) return;
      const nextIds = event.shiftKey ? toggleSelection(selectedIds, id) : [id];
      setSelectedIds(nextIds);
      if (!nextIds.includes(id)) return;
      beginInteraction(
        { type: "move", start: point, ids: unlocked(nextIds), base: doc, axis: null, click: null },
        { type: "move" },
      );
      return;
    }
    // Empty canvas: a marquee, or a click that clears the selection (on release).
    beginInteraction({ type: "marquee", start: point, current: point, additive: event.shiftKey }, { type: "marquee" });
  };

  // pointerdown's detail is always 0, so double-click editing listens for dblclick. Pointer capture makes the
  // viewport its target, so the node comes from the point.
  // A double-click goes one group in, below the selected node; on a selected text it starts editing.
  const onDoubleClick = (event: React.MouseEvent<HTMLDivElement>) => {
    if (tool !== "select" || !doc) return;
    const hit = canvasHitFromElement(document.elementFromPoint(event.clientX, event.clientY));
    const target = hit.kind === "node" ? doubleClickTarget(doc, hit.nodeId, selectedIds) : null;
    if (!target || target.node.locked) return;
    setSelectedIds([target.node.id]);
    if (target.kind === "edit" && target.node.type === "text") {
      setEditingText({ id: target.node.id, value: target.node.content, selectAll: false });
    }
  };

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!doc) return;
    const current = interaction.current;
    if (!current) {
      syncHover(event.target);
      return;
    }
    if (current.type === "pan") {
      setView((prev) => ({
        ...prev,
        pan: {
          x: current.pan.x + (event.clientX - current.start.x),
          y: current.pan.y + (event.clientY - current.start.y),
        },
      }));
      return;
    }
    const point = pointFromEvent(event);
    if (!point) return;
    if (current.type === "path-drag") {
      setPathVertices((prev) => {
        const next = prev.map((vertex) => ({ ...vertex }));
        const vertex = next[current.index];
        if (!vertex) return prev;
        const dx = point.x - vertex.x;
        const dy = point.y - vertex.y;
        vertex.handleOut = Math.hypot(dx, dy) >= PATH_CURVE_THRESHOLD ? { x: dx, y: dy } : null;
        return next;
      });
      return;
    }
    if (current.type === "draw" || current.type === "marquee") {
      interaction.current = { ...current, current: point };
      setTick((value) => value + 1);
      return;
    }
    if (current.type === "move") {
      let dx = point.x - current.start.x;
      let dy = point.y - current.start.y;
      if (current.click) {
        if (Math.hypot(dx, dy) * zoom < DRAG_THRESHOLD) return;
        current.click = null;
      }
      let axis: "x" | "y" | null = null;
      if (event.shiftKey) {
        axis = current.axis;
        if (!axis && Math.max(Math.abs(dx), Math.abs(dy)) * zoom >= DRAG_THRESHOLD) {
          axis = Math.abs(dx) >= Math.abs(dy) ? "x" : "y";
        }
        if (axis === "x") dy = 0;
        if (axis === "y") dx = 0;
      }
      current.axis = axis;
      current.guides = [];
      if (frame && snapping && !event.altKey) {
        current.snap ??= snapTargets(current.base, frame, current.ids);
        const snapped = snapMove(current.snap, dx, dy, zoom, axis);
        current.guides = snapped.guides;
        dx = snapped.dx;
        dy = snapped.dy;
      }
      setDoc(moveByFrameDelta(current.base, current.ids, dx, dy));
      return;
    }
    if (current.type === "resize") {
      const location = findNodeLocation(current.base, current.id);
      const local = frameDeltaToLocal(
        point.x - current.start.x,
        point.y - current.start.y,
        location?.ancestors ?? [],
        location?.node,
      );
      const dx = local.x;
      const dy = local.y;
      // Modifier keys are read on every move, so they can be pressed or let go during the drag.
      if (location?.node.type === "text") {
        if (isTextCorner(current.handle)) {
          setDoc(scaleTextFromCorner(current.base, current.id, current.handle, dx, dy, event.altKey));
        } else if (isTextSide(current.handle)) {
          setDoc(resizeTextWidth(current.base, current.id, current.handle, dx, event.altKey));
        }
        return;
      }
      setDoc(
        resizeFromHandle(current.base, current.id, current.handle, dx, dy, {
          keepRatio: event.shiftKey,
          fromCenter: event.altKey,
        }),
      );
      return;
    }
    if (current.type === "rotate") {
      const angle = Math.atan2(point.y - current.center.y, point.x - current.center.x);
      const free = current.startRotation + ((angle - current.startAngle) * 180) / Math.PI;
      // + 0 turns -0 into 0.
      const rotation = event.shiftKey ? Math.round(free / ROTATION_SNAP) * ROTATION_SNAP + 0 : free;
      setDoc(updateNodes(current.base, [{ id: current.id, patch: { rotation } }]));
    }
  };

  const onPointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    const current = interaction.current;
    endInteraction();
    syncHover(event.target);
    if (!doc || !current) return;
    if (current.type === "draw") {
      const box = boxFromPoints(current.start, current.current);
      const input: AddNodeInput =
        current.tool === "line"
          ? {
              type: "line",
              ...lineFromPoints(current.start, current.current),
              stroke: DEFAULTS.stroke,
              strokeWidth: 2,
            }
          : { type: current.tool, ...box };
      const { document, nodes } = addNodes(doc, [input], frame?.id);
      commit(document);
      setSelectedIds(nodes.map((node) => node.id));
      setTool("select");
      return;
    }
    if (current.type === "path-drag") {
      return;
    }
    if (current.type === "marquee") {
      const { start, current: end } = current;
      if (Math.hypot(end.x - start.x, end.y - start.y) * zoom < DRAG_THRESHOLD) {
        setSelectedIds([]);
        return;
      }
      const hits = frame
        ? marqueeHits(frame, {
            minX: Math.min(start.x, end.x),
            minY: Math.min(start.y, end.y),
            maxX: Math.max(start.x, end.x),
            maxY: Math.max(start.y, end.y),
          })
        : [];
      // Shift at the press or the release adds to the selection.
      const additive = current.additive || event.shiftKey;
      setSelectedIds((prev) => (additive ? [...prev, ...hits.filter((id) => !prev.includes(id))] : hits));
      return;
    }
    if (current.type === "move" && current.click) {
      setSelectedIds(current.click);
      return;
    }
    if (current.type === "move" || current.type === "resize" || current.type === "rotate") {
      const ids = current.type === "move" ? current.ids : [current.id];
      const changed = ids.some((id) => {
        const before = findNode(current.base, id);
        const after = findNode(doc, id);
        return DRAG_FIELDS.some((key) => before?.[key as keyof DesignNode] !== after?.[key as keyof DesignNode]);
      });
      if (changed) commit(doc);
      else setDoc(current.base);
    }
  };

  /** The browser took the pointer (a native drag, a touch gesture): drop the drag without a pointerup. */
  const onPointerCancel = () => {
    const current = interaction.current;
    endInteraction();
    if (current && "base" in current) setDoc(current.base);
  };

  const onWheel = useCallback((event: WheelEvent) => {
    fitted.current = null;
    // Alt+wheel zooms too (仮), for a mouse without pinch; a plain wheel pans.
    if (event.ctrlKey || event.metaKey || event.altKey) {
      event.preventDefault();
      const viewport = event.currentTarget as HTMLElement | null;
      if (!viewport) return;
      const rect = viewport.getBoundingClientRect();
      const pointer = { x: event.clientX - rect.left, y: event.clientY - rect.top };
      const step = Math.max(-WHEEL_ZOOM_MAX, Math.min(WHEEL_ZOOM_MAX, -event.deltaY * WHEEL_ZOOM_PER_DELTA));
      setView((prev) => zoomAround(prev, prev.zoom * Math.exp(step), pointer));
      return;
    }
    setView((prev) => ({
      ...prev,
      pan: { x: prev.pan.x - event.deltaX, y: prev.pan.y - event.deltaY },
    }));
  }, []);

  const draftBox =
    interaction.current?.type === "draw" ? boxFromPoints(interaction.current.start, interaction.current.current) : null;
  const marquee =
    interaction.current?.type === "marquee" ? boxFromPoints(interaction.current.start, interaction.current.current) : null;

  const insertImages = async (files: File[], point: Point) => {
    if (!frame || !doc) return;
    const results = await Promise.allSettled(files.map(fileToDataUrl));
    const sources = results.flatMap(result => result.status === "fulfilled" ? [result.value] : []);
    if (results.length !== sources.length) setError(COPY.imageLoadFailed);
    if (!sources.length || historyRef.current !== history || selectedFrameIdRef.current !== frame.id) return;
    const current = docRef.current;
    if (!current) return;
    const { document, nodes } = addNodes(current, sources.map((src, index) => ({
      type: "image", x: point.x + index * PASTE_OFFSET, y: point.y + index * PASTE_OFFSET,
      width: 160, height: 120, src,
    })), frame.id);
    commit(document);
    setSelectedIds(nodes.map(node => node.id));
    setTool("select");
  };

  const onImageChosen = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file) void insertImages([file], pendingImagePoint.current ?? { x: 40, y: 40 });
  };

  const dropFiles = useEffectEvent(async (files: File[], event: DragEvent) => {
    if (preview || document.querySelector(".modal-backdrop")) return;
    setError(null);
    if (files.length === 1 && files[0].name.endsWith(FILE_EXTENSION)) {
      if (skipWatch.current) return setError(COPY.dropRetry);
      const previous = history?.document;
      if (!(await flushPending())) return;
      try {
        const result = await openDroppedDocument(files[0]);
        if (historyRef.current !== history || history?.document !== previous || interaction.current ||
            scrubBase.current || editingTextRef.current || document.querySelector("[data-draft=true]")) {
          setError(COPY.dropRetry);
          return;
        }
        applyOpened(result);
        if (!window.openDroppedDesign) setStatus(COPY.openedCopy);
      } catch {
        setError(COPY.loadFailed);
      }
      return;
    }
    const point = event.target instanceof Element && event.target.closest(".viewport") ? pointFromEvent(event) : null;
    const images = files.filter(file => /\.(png|jpe?g|gif|webp|svg)$/i.test(file.name));
    if (!point || !images.length) return setError(COPY.unsupportedFile);
    if (images.length !== files.length) setError(COPY.unsupportedFile);
    await insertImages(images, point);
  });

  useEffect(() => {
    function handle(event: DragEvent) {
      if (!event.dataTransfer?.types.includes("Files")) return;
      event.preventDefault();
      if (event.type !== "drop") return;
      // Finish a focused field before deciding whether the current file needs saving.
      flushSync(() => {
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      });
      void dropFiles(Array.from(event.dataTransfer.files), event);
    }
    window.addEventListener("dragover", handle);
    window.addEventListener("drop", handle);
    return () => {
      window.removeEventListener("dragover", handle);
      window.removeEventListener("drop", handle);
    };
  }, []);

  const locate = (id: string, frameId = frame?.id) => {
    if (!doc) return;
    const location = findNodeLocation(doc, id);
    if (!location) return;
    if (frameId) setSelectedFrameId(frameId);
    setSelectedIds([id]);
    const bounds = selectionBounds([location]);
    if (bounds) fitBox(bounds);
  };
  const change = changes[changeIndex];
  const measurement = draftBox ?? (activeInteraction && selectedItems.length ? selectionBounds(selectedItems) : null);
  const templatePicker = templatePickerOpen ? (
    <TemplatePicker
      onChoose={(template) => {
        setTemplatePickerOpen(false);
        void runDocumentDialog({ template });
      }}
      onCancel={closeTemplatePicker}
    />
  ) : null;

  if (home || !filePath || (error && !doc)) {
    return (
      <>
        <StartScreen
          current={doc ? filePath : null}
          onTemplate={template => void runDocumentDialog({ template })}
          onResume={() => setHome(false)}
          recent={recent}
          error={error}
          onNew={() => setTemplatePickerOpen(true)}
          onOpen={() => void runDocumentDialog("open")}
          onOpenRecent={(path) => void runDocumentDialog({ recent: path })}
        />
        {templatePicker}
      </>
    );
  }

  if (!doc || !history) {
    return <div className="start">{COPY.loading}</div>;
  }

  if (!frame) {
    return <div className="start">{COPY.noFrames}</div>;
  }

  const safeArea = safeAreaChoice ?? showsSafeAreaByDefault(frame);

  return (
    <ReportContext.Provider value={setError}>
      <div className={`app ${preview ? "preview" : ""}`}>
        {preview ? null : (
          <Toolbar
            onHome={() => setHome(true)}
            tool={tool}
            filePath={filePath}
            recent={recent}
            canUndo={history.canUndo}
            canRedo={history.canRedo}
            zoom={zoom}
            onZoomIn={zoomIn}
            onZoomOut={zoomOut}
            onZoomFit={() => fitFrame(frame)}
            onZoomReset={zoomReset}
            onTool={setTool}
            onNew={() => setTemplatePickerOpen(true)}
            onOpen={() => void runDocumentDialog("open")}
            onOpenRecent={(path) => void runDocumentDialog({ recent: path })}
            onUndo={() => {
              setChanges([]);
              setDoc(cloneDocument(history.undo()));
              setDirty(true);
            }}
            onRedo={() => {
              setChanges([]);
              setDoc(cloneDocument(history.redo()));
              setDirty(true);
            }}
            onSave={() => void save()}
            onGroup={() => runContextMenuAction("group", selectedIds)}
            onUngroup={() => runContextMenuAction("ungroup", selectedIds)}
            onDuplicate={() => {
              if (!selectedIds.length) return;
              const { document, nodes } = duplicateNodes(doc, selectedIds);
              commit(document);
              setSelectedIds(nodes.map((node) => node.id));
            }}
            onExport={() => {
              setExportTarget("frame");
              setExportOpen(true);
            }}
            safeArea={safeArea}
            onToggleSafeArea={() => setSafeAreaChoice(!safeArea)}
          />
        )}
        <div className="workspace" onContextMenu={preview ? undefined : onWorkspaceContextMenu}>
          {preview ? null : (
            <LayerPanel
              frame={frame}
              frames={frames}
              selectedIds={selectedIds}
              onSelectFrame={(id) => {
                setSelectedFrameId(id);
                setSelectedIds([]);
              }}
              key={filePath}
              changed={changedIds}
              onLocate={locate}
              onBatch={patch => commitOrReport(() => updateNodes(doc, selectedIds.map(id => ({ id, patch }))))}
              onSelect={(id, click, rows) => {
                const prev = selectedRef.current;
                // The anchor is the last row clicked, unless the selection changed elsewhere since (then its last node).
                const anchor = layerAnchor.current.selection === prev ? layerAnchor.current.id : (prev.at(-1) ?? null);
                const next = layerClickSelection(rows, prev, anchor, id, click);
                layerAnchor.current = { id: next.anchor, selection: next.selected };
                // A name's focus and the row's click come before the next render: the second must see the first.
                selectedRef.current = next.selected;
                setSelectedIds(next.selected);
              }}
              onRename={(id, name) => commitOrReport(() => renameNode(doc, id, name))}
              onToggleVisible={(id) => {
                const node = findNode(doc, id);
                if (node) commit(updateNodes(doc, [{ id, patch: { visible: !node.visible } }]));
              }}
              onToggleLocked={(id) => {
                const node = findNode(doc, id);
                if (node) commit(updateNodes(doc, [{ id, patch: { locked: !node.locked } }]));
              }}
              onReorder={(id, direction) => commit(reorderNode(doc, id, direction))}
              onMove={(id, index) => commitOrReport(() => reorderNodes(doc, [id], { to: "index", index }))}
              onAddFrame={() => {
                const { document, frame: created } = addFrame(doc, {
                  name: uniqueFrameName(doc),
                  ...framePlacementToRight(doc),
                });
                commit(document);
                setSelectedFrameId(created.id);
                setSelectedIds([]);
              }}
              onRenameFrame={(id, name) => commitOrReport(() => updateFrame(doc, id, { name }))}
              onDeleteFrame={(id) => {
                const target = findFrame(doc, id);
                if (!target) return;
                if (listFrames(doc).length <= 1) {
                  setError(COPY.lastFrame);
                  return;
                }
                if (target.children.length > 0 && !window.confirm(COPY.deleteFrameConfirm)) return;
                const next = deleteFrame(doc, id);
                commit(next);
                if (selectedFrameId === id) {
                  setSelectedFrameId(listFrames(next)[0]?.frame.id ?? null);
                  setSelectedIds([]);
                }
              }}
            />
          )}
          <Canvas
            previews={previews}
            guides={interaction.current?.type === "move" ? interaction.current.guides ?? [] : []}
            frame={frame}
            documentPath={filePath}
            selected={preview ? [] : selectedItems}
            zoom={preview ? 1 : zoom}
            pan={preview ? { x: 0, y: 0 } : pan}
            cursor={cursor}
            draftBox={draftBox}
            marquee={marquee}
            pathDraft={pathVertices}
            safeArea={safeArea}
            editingText={editingText}
            onViewportPointerDown={onPointerDown}
            onViewportPointerMove={onPointerMove}
            onViewportPointerUp={onPointerUp}
            onViewportPointerCancel={onPointerCancel}
            onViewportDoubleClick={onDoubleClick}
            onViewportPointerLeave={() => {
              if (!interaction.current) setHover({ type: "empty" });
            }}
            onWheel={onWheel}
            onFrameEl={(el) => {
              frameEl.current = el;
            }}
            onTextChange={(value) => {
              if (editingTextRef.current) setEditingText({ ...editingTextRef.current, value });
            }}
            onTextCommit={commitTextEdit}
            vectorizePreview={
              vectorizePreviewing && vectorizePreview && vectorizeTarget?.node.id === vectorizePreview.node.id
                ? { ...vectorizePreview, node: vectorizeTarget.node, ancestors: vectorizeTarget.ancestors }
                : null
            }
          />
          {preview ? null : (
            <ScrubContext.Provider value={scrub}>
              <PropertyPanel
                filePath={filePath}
                frame={frame}
                node={single?.node ?? null}
                multi={
                  selectedItems.length > 1 ? (
                    <MultiProperties
                      items={selectedItems}
                      onChange={(patch) =>
                        commitOrReport(() =>
                          updateNodes(docRef.current ?? doc, selectedIds.map((id) => ({ id, patch }))),
                        )
                      }
                      onMove={moveSelectionTo}
                    />
                  ) : null
                }
                selectedIds={selectedIds}
                fontOptions={fontOptions}
                vectorizing={vectorizing}
                vectorizeStats={vectorizeStats}
                // The latest document: a draft committed on blur and the next field's edit can land in one task.
                onChange={(id, patch) => commitOrReport(() => updateNodes(docRef.current ?? doc, [{ id, patch }]))}
                onDetachInstance={(id) => commitOrReport(() => detachInstance(doc, id))}
                warnings={
                  <>
                    <RemoteImages key={previewSession} frame={frame} update={setPreviews} />
                    <FrameWarnings frame={frame} warnings={warnings} onSelect={(id) => setSelectedIds([id])} testId="panel-warnings" />
                  </>
                }
                instanceMasterName={
                  (() => {
                    const panelNode = selectedItems[0]?.node;
                    return panelNode?.type === "group" && panelNode.instanceOf
                      ? (findNode(doc, panelNode.instanceOf)?.name ?? null)
                      : null;
                  })()
                }
                onFrameChange={(patch) => commitOrReport(() => updateFrame(docRef.current ?? doc, frame.id, patch))}
                onExported={(outPath) => setStatus(COPY.exported(outPath))}
                onError={setError}
                onVectorizeOptions={onVectorizeOptions}
                onVectorizeCancel={() => {
                  setVectorizePreviewing(false);
                  setVectorizePreview(null);
                }}
                onVectorize={(options) => {
                  void (async () => {
                    const node = selectedItems[0]?.node;
                    if (!filePath || !doc || node?.type !== "image") return;
                    // Vectorizing writes the file, which would overwrite the change on disk.
                    if (conflict) {
                      setError(COPY.conflictSaveBlocked);
                      return;
                    }
                    setVectorizing(true);
                    setError(null);
                    setStatus(COPY.vectorizing);
                    skipWatch.current = true;
                    try {
                      if (dirty) {
                        diskStamp.current = (await putDocument(filePath, doc, diskStamp.current)).stamp;
                        lastWritten.current = fingerprint(doc);
                      }
                      const result = await vectorizeViaApi({ path: filePath, id: node.id, ...options });
                      const next = await fetchDocument(filePath);
                      const currentHistory = historyRef.current;
                      if (currentHistory) currentHistory.commit(next.document);
                      setDoc(next.document);
                      setDirty(true);
                      diskStamp.current = next.stamp;
                      lastWritten.current = fingerprint(next.document);
                      setSelectedIds(result.ids[0] ? [result.ids[0].id] : []);
                      setVectorizePreviewing(false);
                      setVectorizePreview(null);
                      setVectorizeStats(null);
                      setStatus(COPY.vectorized);
                    } catch (err) {
                      setError(err instanceof Error ? err.message : COPY.vectorizeFailed);
                    } finally {
                      setVectorizing(false);
                      skipWatch.current = false;
                    }
                  })();
                }}
              >
                <StyleSection
                  style={doc.style}
                  usage={styleUsage(doc)}
                  node={selectedItems[0]?.node ?? null}
                  onStyleChange={(patch) => commitOrReport(() => setStyle(doc, patch).document)}
                  onBind={(use) =>
                    commitOrReport(() => updateNodes(doc, selectedIds.map((id) => ({ id, patch: { use } }))))
                  }
                />
              </PropertyPanel>
            </ScrubContext.Provider>
          )}
        </div>
        {preview ? null : (
          <footer className="status">
            <span data-testid="status-text" aria-live="polite">
              {saving ? COPY.saving : dirty ? COPY.unsaved : status}
            </span>
            {error || conflict ? (
              <span className="error" data-testid="error-text">
                {error ?? COPY.conflict}
                {conflict ? (
                  <>
                    <button
                      type="button"
                      className="text-btn"
                      data-testid="conflict-keep"
                      title={COPY.keepMineHint}
                      onClick={() => void save(docRef.current ?? undefined, { overwrite: true })}
                    >
                      {COPY.keepMine}
                    </button>
                    <button
                      type="button"
                      className="text-btn"
                      data-testid="conflict-reload"
                      title={COPY.reloadHint}
                      onClick={() => {
                        void load(filePath, true);
                        setError(null);
                      }}
                    >
                      {COPY.reload}
                    </button>
                  </>
                ) : null}
              </span>
            ) : null}
            {!connected && <span role="status">{COPY.connecting}</span>}
            {change && !conflict && !error && (
              <div className="change-review" data-testid="change-review">
                <button disabled={change.kind === "Removed"} title={COPY.locate} data-testid="locate-change"
                  onClick={() => locate(change.id, change.frameId)}>
                  {COPY.changes[change.kind]} <span data-doc-content>{change.name}</span>
                </button>
                {changes.length > 1 && <button aria-label={COPY.nextChange} onClick={() => setChangeIndex((changeIndex + 1) % changes.length)}>
                  {changeIndex + 1}/{changes.length} ›
                </button>}
                <button aria-label={COPY.dismiss} onClick={() => setChanges([])}>×</button>
              </div>
            )}
            <div className="status-tools">
              {measurement && <span className="measure" data-testid="measurement">
                {"minX" in measurement
                  ? `X ${Math.round(measurement.minX)}  Y ${Math.round(measurement.minY)}   ${Math.round(measurement.maxX - measurement.minX)} × ${Math.round(measurement.maxY - measurement.minY)}`
                  : `${Math.round(measurement.width)} × ${Math.round(measurement.height)}`}
              </span>}
              <ShareSelection key={filePath} path={filePath} frameId={frame.id} ids={selectedIds}
                unsaved={unsaved || conflict || !!activeInteraction} />
              <button data-testid="snap-toggle" aria-pressed={snapping} onClick={() => setSnapping(!snapping)}
                title={COPY.snapHint}>{COPY.snap}</button>
            </div>
          </footer>
        )}
        {exportOpen && frame ? (
          <ExportDialog
            filePath={filePath}
            frame={frame}
            frames={frames}
            selectedIds={selectedIds}
            initialTarget={exportTarget}
            onClose={() => setExportOpen(false)}
            warnings={warnings}
            onSelectWarning={(id) => {
              setExportOpen(false);
              setSelectedIds([id]);
            }}
            onExported={(outPath) => {
              setExportOpen(false);
              setStatus(COPY.exported(outPath));
            }}
            onError={setError}
          />
        ) : null}
        {templatePicker}
        {contextMenu && !preview ? (
          <ContextMenu
            x={contextMenu.x}
            y={contextMenu.y}
            items={contextMenu.items}
            onClose={() => setContextMenu(null)}
            onAction={(id) => {
              const ids = contextMenu.selectedIds;
              setContextMenu(null);
              runContextMenuAction(id, ids);
            }}
          />
        ) : null}
        <input ref={imageInput} type="file" accept="image/*" hidden onChange={(event) => void onImageChosen(event)} />
        {preview ? (
          <PreviewMarker svg={frameInnerSvg(frame, { documentPath: filePath, imageHrefMode: "browser" })} />
        ) : null}
      </div>
    </ReportContext.Provider>
  );
}

function PreviewMarker({ svg }: { svg: string }) {
  return (
    <span data-testid="preview-svg-len" hidden>
      {svg.length}
    </span>
  );
}

function buildPath(current: DesignDocument, vertices: PathVertex[], parentId?: string) {
  const xs = vertices.map((vertex) => vertex.x);
  const ys = vertices.map((vertex) => vertex.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  const shifted = vertices.map((vertex) => ({
    x: vertex.x - x,
    y: vertex.y - y,
    handleOut: vertex.handleOut,
  }));
  return addNodes(
    current,
    [
      {
        type: "path",
        x,
        y,
        width: Math.max(1, Math.max(...xs) - x),
        height: Math.max(1, Math.max(...ys) - y),
        d: pathVerticesToD(shifted),
        stroke: DEFAULTS.stroke,
        strokeWidth: 2,
      },
    ],
    parentId,
  );
}

/** Rejects when the file cannot be read or is not an image the browser can decode. */
async function fileToDataUrl(file: File): Promise<string> {
  const kind = sniffImageKind(new Uint8Array(await file.slice(0, 1024).arrayBuffer()));
  if (!kind && file.type !== "image/svg+xml") throw new Error(COPY.imageLoadFailed);
  const src = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file.slice(0, file.size, mimeForImageKind(kind ?? "svg")));
  });
  const image = new Image();
  image.src = src;
  await image.decode();
  return src;
}

export type { Frame };
