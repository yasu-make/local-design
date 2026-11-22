import type { ReactNode } from "react";
import type { DesignNode, Frame } from "../core/types";
import { COPY } from "./copy";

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
      <h2>{COPY.properties}</h2>
      {node ? (
        <div className="props">
          <Section title={COPY.position}>
            <div className="prop-grid">
              <Field label={COPY.x} htmlFor="prop-x">
                <Num id="prop-x" testId="prop-x" label={COPY.x} value={node.x} onChange={(x) => onChange(node.id, { x })} />
              </Field>
              <Field label={COPY.y} htmlFor="prop-y">
                <Num id="prop-y" testId="prop-y" label={COPY.y} value={node.y} onChange={(y) => onChange(node.id, { y })} />
              </Field>
              <Field label={COPY.width} htmlFor="prop-w">
                <Num
                  id="prop-w"
                  testId="prop-w"
                  label={COPY.widthFull}
                  value={node.width}
                  onChange={(width) => onChange(node.id, { width })}
                />
              </Field>
              <Field label={COPY.height} htmlFor="prop-h">
                <Num
                  id="prop-h"
                  testId="prop-h"
                  label={COPY.heightFull}
                  value={node.height}
                  onChange={(height) => onChange(node.id, { height })}
                />
              </Field>
              <Field label="°" htmlFor="prop-rot">
                <Num
                  id="prop-rot"
                  testId="prop-rotation"
                  label={COPY.rotation}
                  value={node.rotation}
                  onChange={(rotation) => onChange(node.id, { rotation })}
                />
              </Field>
            </div>
          </Section>
          <Section title={COPY.appearance}>
            <div className="prop-grid">
              <Field label="%" htmlFor="prop-op" wide>
                <Num
                  id="prop-op"
                  testId="prop-opacity"
                  label={COPY.opacity}
                  value={node.opacity}
                  step={0.05}
                  onChange={(opacity) => onChange(node.id, { opacity })}
                />
              </Field>
            </div>
          </Section>
          {"fill" in node && node.type !== "group" && node.type !== "line" && node.type !== "image" ? (
            <Section title={COPY.fill}>
              <Color
                id="prop-fill"
                testId="prop-fill"
                value={node.fill}
                onChange={(fill) => onChange(node.id, { fill })}
              />
            </Section>
          ) : null}
          {"stroke" in node && node.type !== "group" ? (
            <Section title={COPY.stroke}>
              <Color
                id="prop-stroke"
                testId="prop-stroke"
                value={node.stroke}
                onChange={(stroke) => onChange(node.id, { stroke })}
              />
              <div className="prop-grid">
                <Field label={COPY.strokeWidth} htmlFor="prop-sw" wide>
                  <Num
                    id="prop-sw"
                    testId="prop-stroke-width"
                    label={COPY.strokeWidth}
                    value={node.strokeWidth}
                    onChange={(strokeWidth) => onChange(node.id, { strokeWidth })}
                  />
                </Field>
              </div>
            </Section>
          ) : null}
          {node.type === "rect" ? (
            <Section title={COPY.corners}>
              <div className="prop-grid">
                <Field label={COPY.radius} htmlFor="prop-r" wide>
                  <Num
                    id="prop-r"
                    testId="prop-radius"
                    label={COPY.radius}
                    value={node.cornerRadius}
                    onChange={(cornerRadius) => onChange(node.id, { cornerRadius })}
                  />
                </Field>
              </div>
            </Section>
          ) : null}
          {node.type === "text" ? (
            <Section title={COPY.text}>
              <div className="prop-stack">
                <Field label={COPY.font} htmlFor="prop-font" wide>
                  <input
                    id="prop-font"
                    data-testid="prop-font"
                    value={node.fontFamily}
                    onChange={(event) => onChange(node.id, { fontFamily: event.target.value })}
                  />
                </Field>
                <div className="prop-grid">
                  <Field label={COPY.size} htmlFor="prop-fs">
                    <Num
                      id="prop-fs"
                      testId="prop-font-size"
                      label={COPY.size}
                      value={node.fontSize}
                      onChange={(fontSize) => onChange(node.id, { fontSize })}
                    />
                  </Field>
                  <Field label={COPY.weight} htmlFor="prop-fw">
                    <Num
                      id="prop-fw"
                      testId="prop-font-weight"
                      label={COPY.weight}
                      value={node.fontWeight}
                      onChange={(fontWeight) => onChange(node.id, { fontWeight })}
                    />
                  </Field>
                </div>
                <Field label={COPY.content} htmlFor="prop-content" wide>
                  <input
                    id="prop-content"
                    data-testid="prop-content"
                    data-doc-content
                    value={node.content}
                    onChange={(event) => onChange(node.id, { content: event.target.value })}
                  />
                </Field>
              </div>
            </Section>
          ) : null}
        </div>
      ) : (
        <div className="props">
          <Section title={COPY.frame}>
            <div className="prop-stack">
              <Field label={COPY.name} htmlFor="frame-name" wide>
                <input
                  id="frame-name"
                  data-testid="frame-name"
                  data-doc-content
                  value={frame.name}
                  onChange={(event) => onFrameChange({ name: event.target.value })}
                />
              </Field>
              <Field label={COPY.fill} htmlFor="frame-fill" wide>
                <Color
                  id="frame-fill"
                  testId="frame-fill"
                  value={frame.fill}
                  onChange={(fill) => onFrameChange({ fill })}
                />
              </Field>
              <div className="zoom-row">
                <span>{COPY.zoom}</span>
                <span data-testid="zoom-label">{Math.round(zoom * 100)}%</span>
              </div>
            </div>
          </Section>
        </div>
      )}
    </aside>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="prop-section">
      <h3>{title}</h3>
      {children}
    </section>
  );
}

function Field({
  label,
  htmlFor,
  wide,
  children,
}: {
  label: string;
  htmlFor: string;
  wide?: boolean;
  children: ReactNode;
}) {
  const compact = label.length <= 2;
  return (
    <div className={`field ${wide ? "wide" : ""} ${compact ? "compact" : "labeled"}`}>
      <label htmlFor={htmlFor}>{label}</label>
      {children}
    </div>
  );
}

function Num({
  id,
  testId,
  label,
  value,
  step = 1,
  onChange,
}: {
  id: string;
  testId: string;
  label: string;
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
      aria-label={label}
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
    <span className="color-field">
      <input
        type="color"
        aria-label={COPY.color}
        value={hex.length === 4 ? `#${hex[1]}${hex[1]}${hex[2]}${hex[2]}${hex[3]}${hex[3]}` : hex}
        onChange={(event) => onChange(event.target.value)}
      />
      <input
        id={id}
        data-testid={testId}
        value={value ?? ""}
        placeholder={COPY.none}
        onChange={(event) => onChange(event.target.value.trim() === "" ? null : event.target.value)}
      />
    </span>
  );
}
