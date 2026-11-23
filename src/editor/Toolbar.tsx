import {
  Circle,
  Copy,
  Download,
  Group,
  Image as ImageIcon,
  Minus,
  MousePointer2,
  PenTool,
  Redo2,
  Save,
  Square,
  Type,
  Undo2,
  Ungroup,
  type LucideIcon,
} from "lucide-react";
import type { Tool } from "./App";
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
  onDuplicate: () => void;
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
  onDuplicate,
  onExport,
}: Props) {
  return (
    <header className="toolbar">
      <span className="brand">{COPY.brand}</span>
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
      <span className="file" title={filePath} data-testid="file-path" data-doc-content>
        {filePath}
      </span>
    </header>
  );
}
