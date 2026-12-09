import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { DEFAULTS } from "../constants";
import type { DesignNode, Frame, Outline, Paint } from "../core/types";
import { COPY } from "./copy";
import { ColorRow, PaintField } from "./PaintField";
import { AdjustField } from "./AdjustField";
import { EffectsField } from "./EffectsField";
import { ExportSection } from "./ExportSection";

export type VectorizePanelOptions = {
  colors: number;
  detail: number;
  smooth: number;
  removeBackground: boolean;
};

interface Props {
  filePath: string;
  frame: Frame;
  node: DesignNode | null;
  selectedIds: string[];
  zoom: number;
  vectorizing?: boolean;
  vectorizeStats?: { paths: number; subpaths: number; chars: number } | null;
  onChange: (id: string, patch: Record<string, unknown>) => void;
  onFrameChange: (patch: Partial<Frame>) => void;
  onExported: (outPath: string) => void;
  onError: (message: string) => void;
  onVectorize?: (options: VectorizePanelOptions) => void;
  onVectorizeOptions?: (options: VectorizePanelOptions) => void;
  onVectorizeCancel?: () => void;
  onDetachInstance?: (id: string) => void;
  /** Name of the master an instance follows, for the panel label. */
  instanceMasterName?: string | null;
  /** Frame warnings section, shown above the properties. */
  warnings?: ReactNode;
  /** Extra sections shown after the node or frame properties (the Style section). */
  children?: ReactNode;
}

export function PropertyPanel({
  filePath,
  frame,
  node,
  selectedIds,
  zoom,
  vectorizing = false,
  vectorizeStats = null,
  onChange,
  onFrameChange,
  onExported,
  onError,
  onVectorize,
  onVectorizeOptions,
  onVectorizeCancel,
  onDetachInstance,
  instanceMasterName = null,
  warnings = null,
  children,
}: Props) {
  const [colors, setColors] = useState<number>(DEFAULTS.vectorizeColors);
  const [detail, setDetail] = useState<number>(DEFAULTS.vectorizeDetail);
  const [smooth, setSmooth] = useState<number>(DEFAULTS.vectorizeSmooth);
  const [removeBackground, setRemoveBackground] = useState(false);
  useEffect(() => {
    if (node?.type === "image") {
      onVectorizeOptions?.({ colors, detail, smooth, removeBackground });
    }
  }, [node?.id, node?.type, colors, detail, smooth, removeBackground, onVectorizeOptions]);
  return (
    <aside className="panel right" data-testid="property-panel">
      <h2>{COPY.properties}</h2>
      {warnings}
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
                  readOnlyHint={node.type === "text" ? COPY.textSizeFromFont : undefined}
                  onChange={(width) => onChange(node.id, { width })}
                />
              </Field>
              <Field label={COPY.height} htmlFor="prop-h">
                <Num
                  id="prop-h"
                  testId="prop-h"
                  label={COPY.heightFull}
                  value={node.height}
                  readOnlyHint={node.type === "text" ? COPY.textSizeFromFont : undefined}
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
              <Field label={COPY.scaleX} htmlFor="prop-sx">
                <Num
                  id="prop-sx"
                  testId="prop-scale-x"
                  label={COPY.scaleX}
                  value={node.scaleX ?? 1}
                  step={0.05}
                  onChange={(scaleX) => onChange(node.id, { scaleX })}
                />
              </Field>
              <Field label={COPY.scaleY} htmlFor="prop-sy">
                <Num
                  id="prop-sy"
                  testId="prop-scale-y"
                  label={COPY.scaleY}
                  value={node.scaleY ?? 1}
                  step={0.05}
                  onChange={(scaleY) => onChange(node.id, { scaleY })}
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
            <label className="field">
              <span>{COPY.blend}</span>
              <select
                data-testid="prop-blend"
                value={node.blendMode ?? "normal"}
                onChange={(event) => onChange(node.id, { blendMode: event.target.value })}
              >
                <option value="normal">normal</option>
                <option value="multiply">multiply</option>
                <option value="screen">screen</option>
                <option value="overlay">overlay</option>
                <option value="darken">darken</option>
                <option value="lighten">lighten</option>
              </select>
            </label>
            <label className="check-row">
              <input
                type="checkbox"
                data-testid="prop-seam"
                checked={node.seam !== false && node.role !== "decor"}
                onChange={(event) =>
                  onChange(node.id, event.target.checked ? { seam: true, role: "shape" } : { seam: false, role: "decor" })
                }
              />
              {COPY.seam}
            </label>
          </Section>
          {"fill" in node && node.type !== "group" && node.type !== "line" && node.type !== "image" ? (
            <Section title={COPY.fill}>
              <PaintField
                id="prop-fill"
                testId="prop-fill"
                value={node.fill}
                onChange={(fill) => onChange(node.id, { fill })}
              />
            </Section>
          ) : null}
          {"stroke" in node && node.type !== "group" ? (
            <Section title={COPY.stroke}>
              <PaintField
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
                <Field label={COPY.strokeAlign} htmlFor="prop-sa" wide>
                  <select
                    id="prop-sa"
                    data-testid="prop-stroke-align"
                    value={node.strokeAlign ?? "center"}
                    onChange={(event) => onChange(node.id, { strokeAlign: event.target.value })}
                  >
                    <option value="inside">{COPY.alignInside}</option>
                    <option value="center">{COPY.alignCenter}</option>
                    <option value="outside">{COPY.alignOutside}</option>
                  </select>
                </Field>
                <Field label={COPY.strokeJoin} htmlFor="prop-sj">
                  <select
                    id="prop-sj"
                    data-testid="prop-stroke-join"
                    value={node.strokeLineJoin ?? "miter"}
                    onChange={(event) => onChange(node.id, { strokeLineJoin: event.target.value })}
                  >
                    <option value="miter">{COPY.joinMiter}</option>
                    <option value="round">{COPY.joinRound}</option>
                    <option value="bevel">{COPY.joinBevel}</option>
                  </select>
                </Field>
                <Field label={COPY.strokeCap} htmlFor="prop-sc">
                  <select
                    id="prop-sc"
                    data-testid="prop-stroke-cap"
                    value={node.strokeLineCap ?? "butt"}
                    onChange={(event) => onChange(node.id, { strokeLineCap: event.target.value })}
                  >
                    <option value="butt">{COPY.capButt}</option>
                    <option value="round">{COPY.capRound}</option>
                    <option value="square">{COPY.capSquare}</option>
                  </select>
                </Field>
              </div>
            </Section>
          ) : null}
          {node.type === "group" ? (
            <Section title={COPY.outline}>
              <label className="check-row">
                <input
                  type="checkbox"
                  data-testid="prop-outline-enabled"
                  checked={Boolean(node.outline)}
                  onChange={(event) =>
                    onChange(node.id, {
                      outline: event.target.checked
                        ? ({ stroke: "#222222", strokeWidth: 10, strokeLineJoin: "round" } satisfies Outline)
                        : null,
                    })
                  }
                />
                {COPY.outlineEnable}
              </label>
              {node.outline ? (
                <>
                  <PaintField
                    id="prop-outline"
                    testId="prop-outline"
                    value={node.outline.stroke}
                    onChange={(stroke) => onChange(node.id, { outline: { ...node.outline, stroke } })}
                  />
                  <Num
                    id="prop-outline-w"
                    testId="prop-outline-width"
                    label={COPY.strokeWidth}
                    value={node.outline.strokeWidth}
                    onChange={(strokeWidth) => onChange(node.id, { outline: { ...node.outline, strokeWidth } })}
                  />
                  <label className="check-row">
                    <input
                      type="checkbox"
                      data-testid="prop-outline-detail"
                      checked={Boolean(node.outline.detail)}
                      onChange={(event) =>
                        onChange(node.id, { outline: { ...node.outline, detail: event.target.checked } })
                      }
                    />
                    {COPY.outlineDetail}
                  </label>
                  {node.outline.detail ? (
                    <Num
                      id="prop-outline-dw"
                      testId="prop-outline-detail-width"
                      label={COPY.outlineDetailWidth}
                      value={node.outline.detailWidth ?? Math.max(1.5, node.outline.strokeWidth / 3)}
                      onChange={(detailWidth) => onChange(node.id, { outline: { ...node.outline, detailWidth } })}
                    />
                  ) : null}
                </>
              ) : null}
              <label className="check-row">
                <input
                  type="checkbox"
                  data-testid="prop-clip"
                  checked={Boolean(node.clip)}
                  onChange={(event) => onChange(node.id, { clip: event.target.checked })}
                />
                {COPY.clip}
              </label>
              {node.instanceOf ? (
                <div className="prop-stack" data-testid="prop-instance">
                  <p className="hint">
                    {COPY.instanceOf} <strong>{instanceMasterName ?? node.instanceOf}</strong>. {COPY.instanceHelp}
                  </p>
                  <button type="button" data-testid="prop-detach-instance" onClick={() => onDetachInstance?.(node.id)}>
                    {COPY.detachInstance}
                  </button>
                </div>
              ) : (
                <>
                  <label className="check-row">
                    <input
                      type="checkbox"
                      data-testid="prop-component"
                      checked={Boolean(node.component)}
                      onChange={(event) => onChange(node.id, { component: event.target.checked })}
                    />
                    {COPY.component}
                  </label>
                  {node.component ? <p className="hint">{COPY.componentHelp}</p> : null}
                </>
              )}
              <Field label={COPY.mask} htmlFor="prop-mask" wide>
                <select
                  id="prop-mask"
                  data-testid="prop-mask"
                  value={node.mask ?? ""}
                  onChange={(event) => onChange(node.id, { mask: event.target.value || null })}
                >
                  <option value="">{COPY.maskNone}</option>
                  <option value="alpha">{COPY.maskAlpha}</option>
                  <option value="luminance">{COPY.maskLuminance}</option>
                </select>
              </Field>
              <p className="hint">{COPY.clipHelp}</p>
            </Section>
          ) : null}
          {node.type === "image" && onVectorize ? (
            <Section title={COPY.vectorize}>
              <p className="hint">{COPY.vectorizeHelp}</p>
              <Slider
                id="prop-vectorize-colors"
                testId="prop-vectorize-colors"
                label={COPY.vectorizeColors}
                value={colors}
                min={DEFAULTS.vectorizeColorsMin}
                max={DEFAULTS.vectorizeColorsMax}
                step={1}
                onChange={(value) => setColors(Math.round(value))}
              />
              <Slider
                id="prop-vectorize-detail"
                testId="prop-vectorize-detail"
                label={COPY.vectorizeDetail}
                value={detail}
                min={DEFAULTS.vectorizeDetailMin}
                max={DEFAULTS.vectorizeDetailMax}
                step={0.5}
                onChange={setDetail}
              />
              <Slider
                id="prop-vectorize-smooth"
                testId="prop-vectorize-smooth"
                label={COPY.vectorizeSmooth}
                value={smooth}
                min={DEFAULTS.vectorizeSmoothMin}
                max={DEFAULTS.vectorizeSmoothMax}
                step={0.5}
                onChange={setSmooth}
              />
              <label className="check-row">
                <input
                  type="checkbox"
                  data-testid="prop-vectorize-remove-bg"
                  checked={removeBackground}
                  onChange={(event) => setRemoveBackground(event.target.checked)}
                />
                {COPY.vectorizeRemoveBackground}
              </label>
              {vectorizeStats ? (
                <p
                  className="hint"
                  data-testid="vectorize-preview-stats"
                  data-paths={vectorizeStats.paths}
                  data-chars={vectorizeStats.chars}
                >
                  {vectorizeStats.paths} paths · {vectorizeStats.chars} chars
                </p>
              ) : (
                <p className="hint" data-testid="vectorize-preview-stats">
                  {COPY.vectorizing}
                </p>
              )}
              <div className="vectorize-actions">
                <button
                  type="button"
                  className="primary"
                  data-testid="vectorize-button"
                  disabled={vectorizing}
                  onClick={() => onVectorize({ colors, detail, smooth, removeBackground })}
                >
                  {vectorizing ? COPY.vectorizing : COPY.vectorizeApply}
                </button>
                <button
                  type="button"
                  data-testid="vectorize-cancel"
                  disabled={vectorizing}
                  onClick={() => onVectorizeCancel?.()}
                >
                  {COPY.vectorizeCancel}
                </button>
              </div>
            </Section>
          ) : null}
          {node.type === "image" ? (
            <Section title={COPY.image}>
              <div className="prop-grid">
                <Field label={COPY.imageFit} htmlFor="prop-fit">
                  <select
                    id="prop-fit"
                    data-testid="prop-image-fit"
                    value={node.fit ?? "fill"}
                    onChange={(event) => onChange(node.id, { fit: event.target.value })}
                  >
                    <option value="fill">{COPY.fitFill}</option>
                    <option value="cover">{COPY.fitCover}</option>
                    <option value="contain">{COPY.fitContain}</option>
                  </select>
                </Field>
                <Field label={COPY.radius} htmlFor="prop-img-r">
                  <Num
                    id="prop-img-r"
                    testId="prop-image-radius"
                    label={COPY.radius}
                    value={node.cornerRadius ?? 0}
                    onChange={(cornerRadius) => onChange(node.id, { cornerRadius })}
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
                      min={DEFAULTS.textFontSizeRange.min}
                      max={DEFAULTS.textFontSizeRange.max}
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
                <div className="prop-grid">
                  <Field label={COPY.letterSpacing} htmlFor="prop-ls">
                    <Num
                      id="prop-ls"
                      testId="prop-letter-spacing"
                      label={COPY.letterSpacing}
                      value={node.letterSpacing ?? 0}
                      onChange={(letterSpacing) => onChange(node.id, { letterSpacing })}
                    />
                  </Field>
                  <Field label={COPY.lineHeight} htmlFor="prop-lh">
                    <Num
                      id="prop-lh"
                      testId="prop-line-height"
                      label={COPY.lineHeight}
                      step={0.05}
                      min={0.5}
                      value={node.lineHeight ?? 1.2}
                      onChange={(lineHeight) => onChange(node.id, { lineHeight })}
                    />
                  </Field>
                </div>
                <Field label={COPY.textAlign} htmlFor="prop-ta" wide>
                  <select
                    id="prop-ta"
                    data-testid="prop-text-align"
                    value={node.textAlign ?? "left"}
                    onChange={(event) => onChange(node.id, { textAlign: event.target.value })}
                  >
                    <option value="left">{COPY.textAlignLeft}</option>
                    <option value="center">{COPY.textAlignCenter}</option>
                    <option value="right">{COPY.textAlignRight}</option>
                  </select>
                </Field>
                <Field label={COPY.content} htmlFor="prop-content" wide>
                  <textarea
                    id="prop-content"
                    data-testid="prop-content"
                    data-doc-content
                    rows={Math.min(6, Math.max(1, node.content.split("\n").length))}
                    value={node.content}
                    onChange={(event) => onChange(node.id, { content: event.target.value })}
                  />
                </Field>
              </div>
            </Section>
          ) : null}
          <Section title={COPY.effects}>
            <EffectsField value={node.effects ?? []} onChange={(effects) => onChange(node.id, { effects })} />
          </Section>
          <Section title={COPY.adjust}>
            <AdjustField value={node.adjust ?? null} onChange={(adjust) => onChange(node.id, { adjust })} />
          </Section>
          {children}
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
              <div className="prop-grid">
                <Field label={COPY.width} htmlFor="frame-w">
                  <Num
                    id="frame-w"
                    testId="frame-width"
                    label={COPY.widthFull}
                    value={frame.width}
                    onChange={(width) => onFrameChange({ width })}
                  />
                </Field>
                <Field label={COPY.height} htmlFor="frame-h">
                  <Num
                    id="frame-h"
                    testId="frame-height"
                    label={COPY.heightFull}
                    value={frame.height}
                    onChange={(height) => onFrameChange({ height })}
                  />
                </Field>
              </div>
              <Field label={COPY.fill} htmlFor="frame-fill" wide>
                <ColorRow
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
          {children}
        </div>
      )}
      <ExportSection
        filePath={filePath}
        frame={frame}
        selectedIds={selectedIds}
        onExported={onExported}
        onError={onError}
      />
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

function Slider({
  id,
  testId,
  label,
  value,
  min,
  max,
  step,
  onChange,
}: {
  id: string;
  testId: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
}) {
  const shown = Number.isInteger(step) ? String(Math.round(value)) : String(Math.round(value * 10) / 10);
  return (
    <div className="field labeled wide slider-field">
      <label htmlFor={id}>{label}</label>
      <div className="slider-row">
        <input
          id={id}
          data-testid={testId}
          type="range"
          min={min}
          max={max}
          step={step}
          aria-label={label}
          value={value}
          onChange={(event) => onChange(Number(event.target.value))}
        />
        <span className="slider-value" data-testid={`${testId}-value`}>
          {shown}
        </span>
      </div>
    </div>
  );
}

/**
 * Number field. Typing is a draft until Enter or blur, then commits once; an empty or out-of-range draft
 * goes back to the value. Arrow keys, the wheel and steppers commit each step.
 */
function Num({
  id,
  testId,
  label,
  value,
  step = 1,
  min,
  max,
  readOnlyHint,
  onChange,
}: {
  id: string;
  testId: string;
  label: string;
  value: number;
  step?: number;
  min?: number;
  max?: number;
  /** Shown as a read-only field with this tooltip. */
  readOnlyHint?: string;
  onChange: (value: number) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  // The selection can change (and rerender this field for another node) before blur commits the draft.
  const draftTarget = useRef(onChange);
  const shown = Number.isFinite(value) ? value : 0;
  const inRange = (next: number): number | null =>
    Number.isFinite(next) && (min === undefined || next >= min) && (max === undefined || next <= max) ? next : null;
  const parse = (text: string): number | null => inRange(text.trim() === "" ? NaN : Number(text));
  const send = (next: number | null, target: (value: number) => void) => {
    setDraft(null);
    if (next !== null && next !== shown) target(next);
  };
  const decimals = String(step).split(".")[1]?.length ?? 0;
  return (
    <input
      id={id}
      data-testid={testId}
      type="number"
      step={step}
      min={min}
      max={max}
      aria-label={label}
      readOnly={readOnlyHint !== undefined}
      title={readOnlyHint}
      value={draft ?? shown}
      onChange={(event) => {
        // Typing and pasting are InputEvents with an inputType; the wheel and steppers are not.
        if ((event.nativeEvent as InputEvent).inputType) {
          if (draft === null) draftTarget.current = onChange;
          setDraft(event.target.value);
          return;
        }
        send(parse(event.target.value), onChange);
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter" && draft !== null) send(parse(draft), draftTarget.current);
        if (event.key === "Escape") setDraft(null);
        if ((event.key === "ArrowUp" || event.key === "ArrowDown") && readOnlyHint === undefined) {
          event.preventDefault();
          const base = (draft === null ? null : parse(draft)) ?? shown;
          const next = Number((base + (event.key === "ArrowUp" ? step : -step)).toFixed(decimals));
          send(inRange(next), draft === null ? onChange : draftTarget.current);
        }
      }}
      onBlur={() => {
        if (draft !== null) send(parse(draft), draftTarget.current);
      }}
    />
  );
}

export type { Paint };
