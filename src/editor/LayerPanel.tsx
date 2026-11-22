import type { DesignNode, Frame } from "../core/types";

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
      <h2>フレーム</h2>
      <div data-testid="frame-list" style={{ display: "flex", flexWrap: "wrap", gap: 4, marginBottom: 10 }}>
        {frames.map((item) => (
          <button
            key={item.id}
            type="button"
            className={item.id === frame.id ? "active" : ""}
            data-testid={`frame-tab-${item.id}`}
            onClick={() => onSelectFrame(item.id)}
          >
            {item.name}
          </button>
        ))}
      </div>
      <h2>レイヤー</h2>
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
    <div>
      {props.nodes.map((node) => (
        <div key={node.id}>
          <div
            className={`layer ${props.selectedIds.includes(node.id) ? "selected" : ""}`}
            data-testid={`layer-${node.id}`}
            style={{ paddingLeft: 4 + props.depth * 12 }}
            onClick={(event) => props.onSelect(node.id, event.shiftKey)}
          >
            <button
              type="button"
              className="icon"
              data-testid={`layer-hide-${node.id}`}
              title={node.visible ? "非表示" : "表示"}
              onClick={(event) => {
                event.stopPropagation();
                props.onToggleVisible(node.id);
              }}
            >
              {node.visible ? "●" : "○"}
            </button>
            <button
              type="button"
              className="icon"
              data-testid={`layer-lock-${node.id}`}
              title={node.locked ? "ロック解除" : "ロック"}
              onClick={(event) => {
                event.stopPropagation();
                props.onToggleLocked(node.id);
              }}
            >
              {node.locked ? "鎖" : "○"}
            </button>
            <input
              type="text"
              value={node.name}
              data-testid={`layer-name-${node.id}`}
              aria-label="レイヤー名"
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
              title="前面へ"
              onClick={(event) => {
                event.stopPropagation();
                props.onReorder(node.id, "up");
              }}
            >
              ↑
            </button>
            <button
              type="button"
              className="icon"
              data-testid={`layer-down-${node.id}`}
              title="背面へ"
              onClick={(event) => {
                event.stopPropagation();
                props.onReorder(node.id, "down");
              }}
            >
              ↓
            </button>
          </div>
          {node.type === "group" ? (
            <LayerList {...props} nodes={[...node.children].reverse()} depth={props.depth + 1} />
          ) : null}
        </div>
      ))}
    </div>
  );
}
