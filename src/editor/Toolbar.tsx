import type { Tool } from "./App";

const tools: Array<{ id: Tool; label: string }> = [
  { id: "select", label: "選択" },
  { id: "rect", label: "矩形" },
  { id: "ellipse", label: "楕円" },
  { id: "line", label: "線" },
  { id: "path", label: "ペン" },
  { id: "text", label: "テキスト" },
  { id: "image", label: "画像" },
];

interface Props {
  tool: Tool;
  filePath: string;
  canUndo: boolean;
  canRedo: boolean;
  onTool: (tool: Tool) => void;
  onUndo: () => void;
  onRedo: () => void;
  onSave: () => void;
  onGroup: () => void;
  onUngroup: () => void;
  onExport: () => void;
}

export function Toolbar({
  tool,
  filePath,
  canUndo,
  canRedo,
  onTool,
  onUndo,
  onRedo,
  onSave,
  onGroup,
  onUngroup,
  onExport,
}: Props) {
  return (
    <header className="toolbar">
      <div className="group">
        {tools.map((item) => (
          <button
            key={item.id}
            type="button"
            className={tool === item.id ? "active" : ""}
            data-testid={`tool-${item.id}`}
            onClick={() => onTool(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>
      <div className="group">
        <button type="button" data-testid="undo-button" disabled={!canUndo} onClick={onUndo}>
          元に戻す
        </button>
        <button type="button" data-testid="redo-button" disabled={!canRedo} onClick={onRedo}>
          やり直す
        </button>
        <button type="button" data-testid="group-button" onClick={onGroup}>
          グループ化
        </button>
        <button type="button" data-testid="ungroup-button" onClick={onUngroup}>
          解除
        </button>
      </div>
      <div className="group">
        <button type="button" data-testid="save-button" onClick={onSave}>
          保存
        </button>
        <button type="button" data-testid="export-button" onClick={onExport}>
          書き出し
        </button>
      </div>
      <span className="file" title={filePath} data-testid="file-path">
        {filePath}
      </span>
    </header>
  );
}
