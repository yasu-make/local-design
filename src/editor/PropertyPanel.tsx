import type { DesignNode, Frame } from "../core/types";

interface Props {
  frame: Frame;
  node: DesignNode | null;
  zoom: number;
  onChange: (id: string, patch: Record<string, unknown>) => void;
  onFrameChange: (patch: Partial<Frame>) => void;
}

export function PropertyPanel({ frame, node, zoom, onChange, onFrameChange }: Props) {
  return (
    <aside className="panel right" data-testid="property-panel">
      <h2>プロパティ</h2>
      {node ? (
        <div className="props">
          <label htmlFor="prop-x">X</label>
          <Num id="prop-x" testId="prop-x" value={node.x} onChange={(x) => onChange(node.id, { x })} />
          <label htmlFor="prop-y">Y</label>
          <Num id="prop-y" testId="prop-y" value={node.y} onChange={(y) => onChange(node.id, { y })} />
          <label htmlFor="prop-w">幅</label>
          <Num id="prop-w" testId="prop-w" value={node.width} onChange={(width) => onChange(node.id, { width })} />
          <label htmlFor="prop-h">高さ</label>
          <Num id="prop-h" testId="prop-h" value={node.height} onChange={(height) => onChange(node.id, { height })} />
          <label htmlFor="prop-rot">回転</label>
          <Num
            id="prop-rot"
            testId="prop-rotation"
            value={node.rotation}
            onChange={(rotation) => onChange(node.id, { rotation })}
          />
          <label htmlFor="prop-op">不透明度</label>
          <Num
            id="prop-op"
            testId="prop-opacity"
            value={node.opacity}
            step={0.05}
            onChange={(opacity) => onChange(node.id, { opacity })}
          />
          {"fill" in node && node.type !== "group" && node.type !== "line" && node.type !== "image" ? (
            <>
              <label htmlFor="prop-fill">塗り</label>
              <Color
                id="prop-fill"
                testId="prop-fill"
                value={node.fill}
                onChange={(fill) => onChange(node.id, { fill })}
              />
            </>
          ) : null}
          {"stroke" in node && node.type !== "group" ? (
            <>
              <label htmlFor="prop-stroke">線</label>
              <Color
                id="prop-stroke"
                testId="prop-stroke"
                value={node.stroke}
                onChange={(stroke) => onChange(node.id, { stroke })}
              />
              <label htmlFor="prop-sw">線幅</label>
              <Num
                id="prop-sw"
                testId="prop-stroke-width"
                value={node.strokeWidth}
                onChange={(strokeWidth) => onChange(node.id, { strokeWidth })}
              />
            </>
          ) : null}
          {node.type === "rect" ? (
            <>
              <label htmlFor="prop-r">角丸</label>
              <Num
                id="prop-r"
                testId="prop-radius"
                value={node.cornerRadius}
                onChange={(cornerRadius) => onChange(node.id, { cornerRadius })}
              />
            </>
          ) : null}
          {node.type === "text" ? (
            <>
              <label htmlFor="prop-font">フォント</label>
              <input
                id="prop-font"
                data-testid="prop-font"
                value={node.fontFamily}
                onChange={(event) => onChange(node.id, { fontFamily: event.target.value })}
              />
              <label htmlFor="prop-fs">サイズ</label>
              <Num
                id="prop-fs"
                testId="prop-font-size"
                value={node.fontSize}
                onChange={(fontSize) => onChange(node.id, { fontSize })}
              />
              <label htmlFor="prop-fw">太さ</label>
              <Num
                id="prop-fw"
                testId="prop-font-weight"
                value={node.fontWeight}
                onChange={(fontWeight) => onChange(node.id, { fontWeight })}
              />
              <label htmlFor="prop-content">文字</label>
              <input
                id="prop-content"
                data-testid="prop-content"
                value={node.content}
                onChange={(event) => onChange(node.id, { content: event.target.value })}
              />
            </>
          ) : null}
        </div>
      ) : (
        <div className="props">
          <label htmlFor="frame-name">フレーム</label>
          <input
            id="frame-name"
            data-testid="frame-name"
            value={frame.name}
            onChange={(event) => onFrameChange({ name: event.target.value })}
          />
          <label htmlFor="frame-fill">背景</label>
          <Color
            id="frame-fill"
            testId="frame-fill"
            value={frame.fill}
            onChange={(fill) => onFrameChange({ fill })}
          />
          <span>表示倍率</span>
          <span data-testid="zoom-label">{Math.round(zoom * 100)}%</span>
        </div>
      )}
    </aside>
  );
}

function Num({
  id,
  testId,
  value,
  step = 1,
  onChange,
}: {
  id: string;
  testId: string;
  value: number;
  step?: number;
  onChange: (value: number) => void;
}) {
  return (
    <input
      id={id}
      data-testid={testId}
      type="number"
      step={step}
      value={Number.isFinite(value) ? value : 0}
      onChange={(event) => onChange(Number(event.target.value))}
    />
  );
}

function Color({
  id,
  testId,
  value,
  onChange,
}: {
  id: string;
  testId: string;
  value: string | null;
  onChange: (value: string | null) => void;
}) {
  const hex = value && /^#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})$/.test(value) ? value : "#000000";
  return (
    <span style={{ display: "flex", gap: 4 }}>
      <input
        type="color"
        aria-label="色"
        value={hex.length === 4 ? `#${hex[1]}${hex[1]}${hex[2]}${hex[2]}${hex[3]}${hex[3]}` : hex}
        onChange={(event) => onChange(event.target.value)}
      />
      <input
        id={id}
        data-testid={testId}
        value={value ?? ""}
        placeholder="なし"
        onChange={(event) => onChange(event.target.value.trim() === "" ? null : event.target.value)}
      />
    </span>
  );
}
