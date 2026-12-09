import { useEffect, useMemo, useRef } from "react";
import { ancestorTransformAttr, isTextCorner, nodeTransformAttr } from "../core/document";
import { DEFAULT_LINE_HEIGHT, textLines, textMetricsOrEstimate } from "../core/text-layout";
import { nodeFrameMatrix } from "../core/transform";
import { SAFE_AREA_INSET } from "../core/safe-area";
import type { DesignNode, Frame, TextNode } from "../core/types";
import { frameInnerSvg } from "../core/svg";
import { pathVerticesToD, type PathVertex, type Point } from "./geometry";
import type { EditingText } from "./App";
import { RESIZE_HANDLE_IDS, type ResizeHandleId } from "./cursor";

interface DraftBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SelectedItem {
  node: DesignNode;
  ancestors: DesignNode[];
}

interface Props {
  frame: Frame;
  documentPath?: string;
  selected: SelectedItem[];
  zoom: number;
  pan: Point;
  cursor: string;
  draftBox: DraftBox | null;
  pathDraft: PathVertex[] | null;
  safeArea: boolean;
  editingText: EditingText | null;
  onViewportPointerDown: (event: React.PointerEvent<HTMLDivElement>) => void;
  onViewportPointerMove: (event: React.PointerEvent<HTMLDivElement>) => void;
  onViewportPointerUp: (event: React.PointerEvent<HTMLDivElement>) => void;
  onViewportPointerCancel: () => void;
  onViewportDoubleClick: (event: React.MouseEvent<HTMLDivElement>) => void;
  onViewportPointerLeave: () => void;
  onWheel: (event: WheelEvent) => void;
  onFrameEl: (el: HTMLDivElement | null) => void;
  onTextChange: (value: string) => void;
  onTextCommit: () => void;
  vectorizePreview?: {
    node: DesignNode;
    ancestors: DesignNode[];
    layers: Array<{ fill: string; d: string }>;
  } | null;
}

export function Canvas({
  frame,
  documentPath,
  selected,
  zoom,
  pan,
  cursor,
  draftBox,
  pathDraft,
  safeArea,
  editingText,
  onViewportPointerDown,
  onViewportPointerMove,
  onViewportPointerUp,
  onViewportPointerCancel,
  onViewportDoubleClick,
  onViewportPointerLeave,
  onWheel,
  onFrameEl,
  onTextChange,
  onTextCommit,
  vectorizePreview = null,
}: Props) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const onWheelRef = useRef(onWheel);
  onWheelRef.current = onWheel;

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const handleWheel = (event: WheelEvent) => {
      onWheelRef.current(event);
    };
    viewport.addEventListener("wheel", handleWheel, { passive: false });
    return () => viewport.removeEventListener("wheel", handleWheel);
  }, []);

  // Pan, zoom, hover, and cursor changes rerender this component; only a new frame needs new SVG.
  const frameSvg = useMemo(
    () => ({ __html: frameInnerSvg(frame, { interactive: true, documentPath, imageHrefMode: "browser" }) }),
    [frame, documentPath],
  );

  return (
    <div
      ref={viewportRef}
      className="viewport"
      data-testid="canvas-viewport"
      style={{ cursor }}
      onPointerDown={onViewportPointerDown}
      onPointerMove={onViewportPointerMove}
      onPointerUp={onViewportPointerUp}
      onPointerCancel={onViewportPointerCancel}
      onDoubleClick={onViewportDoubleClick}
      onPointerLeave={onViewportPointerLeave}
      onPointerCancel={(e) => console.log(`[dbg] pointercancel id=${e.pointerId}`)}
      onLostPointerCapture={(e) => console.log(`[dbg] lostpointercapture id=${e.pointerId}`)}
      onGotPointerCapture={(e) => console.log(`[dbg] gotpointercapture id=${e.pointerId}`)}
      onClickCapture={(e) => console.log(`[dbg] click detail=${e.detail}`)}
      onDoubleClickCapture={() => console.log(`[dbg] dblclick`)}
      onDragStartCapture={(e) => console.log(`[dbg] dragstart target=${(e.target as Node).nodeName} sel=${JSON.stringify(window.getSelection()?.toString())}`)}
      onSelectCapture={() => console.log(`[dbg] select`)}
    >
      <div
        className="world"
        data-testid="world"
        style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }}
      >
        <div className="frame-block" style={{ width: frame.width, height: frame.height }}>
          <div className="frame-label" data-testid="frame-label" data-doc-content>
            {frame.name}
          </div>
          <div
            ref={onFrameEl}
            className="frame-surface"
            data-testid="frame-surface"
            style={{
              width: frame.width,
              height: frame.height,
              background: frame.fill ?? "transparent",
            }}
          >
            <svg
              xmlns="http://www.w3.org/2000/svg"
              width={frame.width}
              height={frame.height}
              viewBox={`0 0 ${frame.width} ${frame.height}`}
              style={{ width: frame.width, height: frame.height, display: "block" }}
              dangerouslySetInnerHTML={frameSvg}
            />
          </div>
        </div>
        <svg
          className="overlay"
          width={frame.width}
          height={frame.height}
          viewBox={`0 0 ${frame.width} ${frame.height}`}
        >
          {safeArea ? (
            <rect
              className="safe-area-guide"
              data-testid="safe-area-guide"
              x={frame.width * SAFE_AREA_INSET}
              y={frame.height * SAFE_AREA_INSET}
              width={frame.width * (1 - 2 * SAFE_AREA_INSET)}
              height={frame.height * (1 - 2 * SAFE_AREA_INSET)}
              strokeWidth={1 / zoom}
              strokeDasharray={`${4 / zoom} ${4 / zoom}`}
            />
          ) : null}
          {selected.map(({ node, ancestors }) => {
            const wrap = [ancestorTransformAttr(ancestors), nodeTransformAttr(node)].filter(Boolean).join(" ");
            const handleSize = 7 / zoom;
            return (
              <g key={node.id} transform={wrap || undefined}>
                <rect
                  x={0}
                  y={0}
                  width={node.width}
                  height={node.height}
                  fill="none"
                  stroke="var(--accent)"
                  strokeWidth={1 / zoom}
                />
                {handles(node).map((handle) => (
                  <rect
                    key={handle.id}
                    data-handle={handle.id}
                    data-node-id={node.id}
                    className="handle"
                    x={handle.x - handleSize / 2}
                    y={handle.y - handleSize / 2}
                    width={handleSize}
                    height={handleSize}
                    rx={1 / zoom}
                  />
                ))}
                <circle
                  className="rotate-handle"
                  data-handle="rotate"
                  data-node-id={node.id}
                  cx={node.width / 2}
                  cy={-22 / zoom}
                  r={4.5 / zoom}
                />
              </g>
            );
          })}
          {vectorizePreview ? (
            <g
              data-testid="vectorize-preview"
              transform={[
                ancestorTransformAttr(vectorizePreview.ancestors),
                nodeTransformAttr(vectorizePreview.node),
              ]
                .filter(Boolean)
                .join(" ")}
            >
              <rect
                x={0}
                y={0}
                width={vectorizePreview.node.width}
                height={vectorizePreview.node.height}
                fill="var(--bg-canvas)"
                opacity={0.78}
              />
              {vectorizePreview.layers.map((layer, index) => (
                <path key={`${layer.fill}-${index}`} d={layer.d} fill={layer.fill} fillRule="evenodd" />
              ))}
            </g>
          ) : null}
          {draftBox ? (
            <rect className="draft" x={draftBox.x} y={draftBox.y} width={draftBox.width} height={draftBox.height} />
          ) : null}
          {pathDraft && pathDraft.length > 0 ? (
            <g data-testid="path-draft-group">
              <path
                data-testid="path-draft"
                fill="none"
                stroke="var(--accent)"
                strokeWidth={1.5 / zoom}
                d={pathVerticesToD(pathDraft)}
              />
              {pathDraft.map((vertex, index) => (
                <circle
                  key={`path-anchor-${index}`}
                  className={index === 0 && pathDraft.length >= 3 ? "path-anchor close" : "path-anchor"}
                  data-path-anchor={index}
                  data-testid={`path-anchor-${index}`}
                  cx={vertex.x}
                  cy={vertex.y}
                  r={5 / zoom}
                />
              ))}
            </g>
          ) : null}
        </svg>
        {selected.map(({ node, ancestors }) =>
          node.id === editingText?.id && node.type === "text" ? (
            <TextEditor
              key={node.id}
              node={node}
              ancestors={ancestors}
              zoom={zoom}
              editing={editingText}
              onChange={onTextChange}
              onCommit={onTextCommit}
            />
          ) : null,
        )}
      </div>
    </div>
  );
}

const HANDLE_FRACTION: Record<ResizeHandleId, [number, number]> = {
  nw: [0, 0],
  n: [0.5, 0],
  ne: [1, 0],
  e: [1, 0.5],
  se: [1, 1],
  s: [0.5, 1],
  sw: [0, 1],
  w: [0, 0.5],
};

function handles(node: DesignNode) {
  const ids = node.type === "text" ? RESIZE_HANDLE_IDS.filter(isTextCorner) : RESIZE_HANDLE_IDS;
  console.log(`[dbg] handles render node=${node.id.slice(0, 6)} w=${node.width.toFixed(1)} h=${node.height.toFixed(1)} x=${node.x.toFixed(1)} y=${node.y.toFixed(1)}`);
  return ids.map((id) => {
    const [fx, fy] = HANDLE_FRACTION[id];
    return { id, x: fx * node.width, y: fy * node.height };
  });
}

/** Typical ascent minus descent, in em: puts the textarea baseline near the SVG baseline (fontSize below the top). */
const BASELINE_SHIFT_EM = 0.36;

/**
 * Edits text in place: drawn with the node's transform and type settings over the SVG text, which is hidden
 * while editing. Sized from the typed lines so nothing is cut off.
 */
function TextEditor({
  node,
  ancestors,
  zoom,
  editing,
  onChange,
  onCommit,
}: {
  node: TextNode;
  ancestors: DesignNode[];
  zoom: number;
  editing: EditingText;
  onChange: (value: string) => void;
  onCommit: () => void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const selectAll = editing.selectAll;
  useEffect(() => {
    // After the pointer events that started editing, so their default focus handling does not blur it.
    const frame = requestAnimationFrame(() => {
      const el = ref.current;
      if (!el) return;
      el.focus();
      if (selectAll) el.select();
      else el.setSelectionRange(el.value.length, el.value.length);
    });
    return () => cancelAnimationFrame(frame);
  }, [selectAll]);
  const fontSize = node.fontSize;
  const lineHeight = fontSize * (node.lineHeight ?? DEFAULT_LINE_HEIGHT);
  const align = node.textAlign ?? "left";
  const caretRoom = fontSize;
  const inkRight = textMetricsOrEstimate({ ...node, content: editing.value }).box[2];
  const m = nodeFrameMatrix(node, ancestors);
  const offsetX = align === "center" ? -caretRoom / 2 : align === "right" ? -caretRoom : 0;
  const offsetY = fontSize * (1 - BASELINE_SHIFT_EM) - lineHeight / 2;
  return (
    <>
      <style>{`.frame-surface [data-node-id="${CSS.escape(node.id)}"] { visibility: hidden; }`}</style>
      <textarea
        ref={ref}
        className="text-editor"
        data-testid="text-editor"
        data-doc-content
        wrap="off"
        spellCheck={false}
        style={{
          transform: `matrix(${m.a}, ${m.b}, ${m.c}, ${m.d}, ${m.e}, ${m.f}) translate(${offsetX}px, ${offsetY}px)`,
          width: Math.max(inkRight, fontSize) + caretRoom,
          height: textLines(editing.value).length * lineHeight,
          fontFamily: node.fontFamily,
          fontSize,
          fontWeight: node.fontWeight,
          lineHeight: `${lineHeight}px`,
          letterSpacing: node.letterSpacing ?? 0,
          textAlign: align,
          color: typeof node.fill === "string" ? node.fill : "#222",
          outline: `${1 / zoom}px dashed var(--accent)`,
        }}
        value={editing.value}
        onChange={(event) => onChange(event.target.value)}
        onBlur={onCommit}
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          event.preventDefault();
          onCommit();
        }}
        onPointerDown={(event) => event.stopPropagation()}
      />
    </>
  );
}
