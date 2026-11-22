import { useRef } from "react";
import { ancestorTransformAttr } from "../core/document";
import type { DesignNode, Frame } from "../core/types";
import { frameInnerSvg } from "../core/svg";
import { clientToFrame, pathVerticesToD, type PathVertex, type Point } from "./geometry";
import type { Tool } from "./App";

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
  tool: Tool;
  zoom: number;
  pan: Point;
  spaceDown: boolean;
  draftBox: DraftBox | null;
  pathDraft: PathVertex[] | null;
  editingText: { id: string; value: string } | null;
  onViewportPointerDown: (event: React.PointerEvent<HTMLDivElement>) => void;
  onViewportPointerMove: (event: React.PointerEvent<HTMLDivElement>) => void;
  onViewportPointerUp: (event: React.PointerEvent<HTMLDivElement>) => void;
  onWheel: (event: React.WheelEvent<HTMLDivElement>) => void;
  onFrameEl: (el: HTMLDivElement | null) => void;
  onTextChange: (value: string) => void;
  onTextCommit: () => void;
}

export function Canvas({
  frame,
  documentPath,
  selected,
  tool,
  zoom,
  pan,
  spaceDown,
  draftBox,
  pathDraft,
  editingText,
  onViewportPointerDown,
  onViewportPointerMove,
  onViewportPointerUp,
  onWheel,
  onFrameEl,
  onTextChange,
  onTextCommit,
}: Props) {
  const viewportRef = useRef<HTMLDivElement>(null);

  return (
    <div
      ref={viewportRef}
      className={`viewport ${spaceDown || tool === "select" ? "" : ""} ${spaceDown ? "panning" : ""}`}
      data-testid="canvas-viewport"
      onPointerDown={onViewportPointerDown}
      onPointerMove={onViewportPointerMove}
      onPointerUp={onViewportPointerUp}
      onWheel={onWheel}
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
              dangerouslySetInnerHTML={{
                __html: frameInnerSvg(frame, {
                  interactive: true,
                  documentPath,
                  imageHrefMode: "browser",
                }),
              }}
            />
          </div>
        </div>
        <svg
          className="overlay"
          width={frame.width}
          height={frame.height}
          viewBox={`0 0 ${frame.width} ${frame.height}`}
        >
          {selected.map(({ node, ancestors }) => {
            const wrap = ancestorTransformAttr(ancestors);
            const handleSize = 7 / zoom;
            return (
              <g key={node.id} transform={wrap || undefined}>
                <rect
                  x={node.x}
                  y={node.y}
                  width={node.width}
                  height={node.height}
                  fill="none"
                  stroke="var(--accent)"
                  strokeWidth={1 / zoom}
                  transform={
                    node.rotation
                      ? `rotate(${node.rotation} ${node.x + node.width / 2} ${node.y + node.height / 2})`
                      : undefined
                  }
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
                    style={{ cursor: handle.cursor }}
                  />
                ))}
                <circle
                  className="rotate-handle"
                  data-handle="rotate"
                  data-node-id={node.id}
                  cx={node.x + node.width / 2}
                  cy={node.y - 22 / zoom}
                  r={4.5 / zoom}
                />
              </g>
            );
          })}
          {draftBox ? (
            <rect className="draft" x={draftBox.x} y={draftBox.y} width={draftBox.width} height={draftBox.height} />
          ) : null}
          {pathDraft && pathDraft.length > 0 ? (
            <path
              data-testid="path-draft"
              fill="none"
              stroke="var(--accent)"
              strokeWidth={1.5 / zoom}
              d={pathVerticesToD(pathDraft)}
            />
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

function handles(node: DesignNode) {
  const x = node.x;
  const y = node.y;
  const w = node.width;
  const h = node.height;
  return [
    { id: "nw", x, y, cursor: "nwse-resize" },
    { id: "n", x: x + w / 2, y, cursor: "ns-resize" },
    { id: "ne", x: x + w, y, cursor: "nesw-resize" },
    { id: "e", x: x + w, y: y + h / 2, cursor: "ew-resize" },
    { id: "se", x: x + w, y: y + h, cursor: "nwse-resize" },
    { id: "s", x: x + w / 2, y: y + h, cursor: "ns-resize" },
    { id: "sw", x, y: y + h, cursor: "nesw-resize" },
    { id: "w", x, y: y + h / 2, cursor: "ew-resize" },
  ];
}

export function pointOnFrame(event: { clientX: number; clientY: number }, frameEl: Element, zoom: number): Point {
  return clientToFrame(event, frameEl, zoom);
}
