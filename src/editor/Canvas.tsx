import { useEffect, useMemo, useRef } from "react";
import { ancestorTransformAttr, nodeTransformAttr } from "../core/document";
import { SAFE_AREA_INSET } from "../core/safe-area";
import type { DesignNode, Frame } from "../core/types";
import { frameInnerSvg } from "../core/svg";
import { clientToFrame, pathVerticesToD, type PathVertex, type Point } from "./geometry";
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
  editingText: { id: string; value: string } | null;
  onViewportPointerDown: (event: React.PointerEvent<HTMLDivElement>) => void;
  onViewportPointerMove: (event: React.PointerEvent<HTMLDivElement>) => void;
  onViewportPointerUp: (event: React.PointerEvent<HTMLDivElement>) => void;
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
      onPointerLeave={onViewportPointerLeave}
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
        {editingText
          ? selected
              .filter((item) => item.node.id === editingText.id)
              .map(({ node, ancestors }) => (
                <textarea
                  key={node.id}
                  className="text-editor"
                  data-testid="text-editor"
                  data-doc-content
                  style={{
                    left: node.x + ancestors.reduce((sum, item) => sum + item.x, 0),
                    top: node.y + ancestors.reduce((sum, item) => sum + item.y, 0),
                    width: node.width,
                    height: Math.max(node.height, node.type === "text" ? node.fontSize + 4 : 20),
                    fontFamily: node.type === "text" ? node.fontFamily : "sans-serif",
                    fontSize: node.type === "text" ? node.fontSize : 16,
                    fontWeight: node.type === "text" ? node.fontWeight : 400,
                    color:
                      node.type === "text" && typeof node.fill === "string" ? node.fill : "#222",
                  }}
                  value={editingText.value}
                  onChange={(event) => onTextChange(event.target.value)}
                  onBlur={onTextCommit}
                  onPointerDown={(event) => event.stopPropagation()}
                />
              ))
          : null}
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
  return RESIZE_HANDLE_IDS.map((id) => {
    const [fx, fy] = HANDLE_FRACTION[id];
    return { id, x: fx * node.width, y: fy * node.height };
  });
}

export function pointOnFrame(event: { clientX: number; clientY: number }, frameEl: Element, zoom: number): Point {
  return clientToFrame(event, frameEl, zoom);
}
