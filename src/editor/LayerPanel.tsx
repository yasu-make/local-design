import {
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
  Square,
  Type,
  type LucideIcon,
} from "lucide-react";
import type { DesignNode, Frame } from "../core/types";
import { COPY } from "./copy";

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
}: Props) {
  return (
    <aside className="panel" data-testid="layer-panel">
      <h2>{COPY.frames}</h2>
      <div className="frame-tabs" data-testid="frame-list">
        {frames.map((item) => (
          <button
            key={item.id}
            type="button"
            className={item.id === frame.id ? "active" : ""}
            data-testid={`frame-tab-${item.id}`}
            data-doc-content
            onClick={() => onSelectFrame(item.id)}
          >
            {item.name}
          </button>
        ))}
      </div>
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
              <input
                type="text"
                value={node.name}
                data-testid={`layer-name-${node.id}`}
                data-doc-content
                aria-label={COPY.layerName}
                onChange={(event) => props.onRename(node.id, event.target.value)}
                onFocus={() => props.onSelect(node.id, false)}
                onClick={(event) => {
                  event.stopPropagation();
                  props.onSelect(node.id, false);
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
