import type { Guide } from "./guides";
import { useEffect, useMemo, useRef } from "react";
import { ancestorTransformAttr, isTextCorner, isTextSide, nodeTransformAttr } from "../core/document";
import { lineHeightPx, textLayoutLines, textMetricsOrEstimate, wrapsText } from "../core/text-layout";
import { apply, applyLinear, nodeFrameMatrix } from "../core/transform";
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
  guides: Guide[];
  frame: Frame;
  documentPath?: string;
  previews: ReadonlyMap<string, string>;
  selected: SelectedItem[];
  zoom: number;
  pan: Point;
  cursor: string;
  draftBox: DraftBox | null;
  /** The marquee being dragged on empty canvas. */
  marquee: DraftBox | null;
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
  guides,
  frame,
  documentPath,
  previews,
  selected,
  zoom,
  pan,
  cursor,
  draftBox,
  marquee,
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
    () => ({ __html: frameInnerSvg(frame, { interactive: true, documentPath, previews, imageHrefMode: "browser" }) }),
    [frame, documentPath, previews],
  );

  const editingItem = editingText ? selected.find((item) => item.node.id === editingText.id) : undefined;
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
    >
      <div
        className="world"
        data-testid="world"
        style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }}
      >
        <div className="frame-block" style={{ width: frame.width, height: frame.height }}>
          <div className="frame-label" style={{ fontSize: 11 / zoom, top: -18 / zoom }} data-testid="frame-label" data-doc-content>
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
          {guides.map(({ axis, at, from, to }) => (
            <line key={axis} data-testid={`guide-${axis}`} stroke="var(--guide)" strokeWidth={1 / zoom}
              x1={axis === "x" ? at : from} y1={axis === "y" ? at : from}
              x2={axis === "x" ? at : to} y2={axis === "y" ? at : to} />
          ))}
          {selected.map(({ node, ancestors }) => {
            // Drawn in frame space, so a scaled node or group does not scale its handles.
            const m = nodeFrameMatrix(node, ancestors);
            const at = (fx: number, fy: number) => apply(m, fx * node.width, fy * node.height);
            const angle = (Math.atan2(m.b, m.a) * 180) / Math.PI;
            const handleSize = 7 / zoom;
            const top = at(0.5, 0);
            // Above the top edge, along the node's own up direction.
            const down = applyLinear(m, 0, 1);
            const downLength = Math.hypot(down.x, down.y) || 1;
            const rotateHandle = {
              x: top.x - (down.x / downLength) * (22 / zoom),
              y: top.y - (down.y / downLength) * (22 / zoom),
            };
            return (
              <g key={node.id}>
                <polygon
                  points={[at(0, 0), at(1, 0), at(1, 1), at(0, 1)].map((p) => `${p.x},${p.y}`).join(" ")}
                  fill="none"
                  stroke="var(--accent)"
                  strokeWidth={1 / zoom}
                />
                {handles(node).map((handle) => {
                  const p = at(handle.fx, handle.fy);
                  return (
                    <rect
                      key={handle.id}
                      data-handle={handle.id}
                      data-node-id={node.id}
                      className="handle"
                      x={p.x - handleSize / 2}
                      y={p.y - handleSize / 2}
                      width={handleSize}
                      height={handleSize}
                      rx={1 / zoom}
                      transform={angle ? `rotate(${angle} ${p.x} ${p.y})` : undefined}
                    />
                  );
                })}
                <circle
                  className="rotate-handle"
                  data-handle="rotate"
                  data-node-id={node.id}
                  cx={rotateHandle.x}
                  cy={rotateHandle.y}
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
          {marquee ? (
            <rect
              className="marquee"
              data-testid="marquee"
              x={marquee.x}
              y={marquee.y}
              width={marquee.width}
              height={marquee.height}
              strokeWidth={1 / zoom}
              strokeDasharray={`${4 / zoom} ${3 / zoom}`}
            />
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
        {editingItem?.node.type === "text" && editingText ? (
          <TextEditor
            key={editingItem.node.id}
            node={editingItem.node}
            ancestors={editingItem.ancestors}
            zoom={zoom}
            editing={editingText}
            onChange={onTextChange}
            onCommit={onTextCommit}
          />
        ) : null}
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
  const ids = node.type === "text" ? RESIZE_HANDLE_IDS.filter((id) => isTextCorner(id) || isTextSide(id)) : RESIZE_HANDLE_IDS;
  return ids.map((id) => {
    const [fx, fy] = HANDLE_FRACTION[id];
    return { id, fx, fy };
  });
}

/** Typical ascent minus descent, in em: puts the textarea baseline near the SVG baseline (fontSize below the top). */
const BASELINE_SHIFT_EM = 0.36;

/**
 * Edits text in place: drawn with the node's transform and type settings over the SVG text, which is hidden
 * while editing. Sized from the typed lines so nothing is cut off; fixed-width text wraps at its width.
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
  const lineHeight = lineHeightPx(node);
  const align = node.textAlign ?? "left";
  const wraps = wrapsText(node);
  const caretRoom = wraps ? 0 : fontSize;
  const edited = { ...node, content: editing.value };
  const layout = textMetricsOrEstimate(edited);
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
        wrap={wraps ? "soft" : "off"}
        spellCheck={false}
        style={{
          transform: `matrix(${m.a}, ${m.b}, ${m.c}, ${m.d}, ${m.e}, ${m.f}) translate(${offsetX}px, ${offsetY}px)`,
          width: wraps ? node.width : Math.max(layout.box[2], fontSize) + caretRoom,
          height: textLayoutLines(edited, layout).length * lineHeight,
          whiteSpace: wraps ? "pre-wrap" : undefined,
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
