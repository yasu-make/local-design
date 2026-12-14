import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { DEFAULTS } from "../constants";
import { wrapsText } from "../core/text-layout";
import type { DesignNode, Frame, Outline, Paint } from "../core/types";
import { COPY } from "./copy";
import { ColorRow, PaintField } from "./PaintField";
import { AdjustField } from "./AdjustField";
import { EffectsField } from "./EffectsField";
import { ExportSection } from "./ExportSection";
import { NumberField, TextField } from "./fields";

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
  /** Shown in place of the node properties when several nodes are selected. */
  multi?: ReactNode;
  selectedIds: string[];
  /** Suggestions for the font field; any other name can still be typed. */
  fontOptions: string[];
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
  multi = null,
  selectedIds,
  fontOptions,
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
      {multi ? (
        <div className="props">
          {multi}
          {children}
        </div>
      ) : node ? (
        <div className="props">
          <Section title={COPY.position}>
            <div className="prop-grid">
              <Field label={COPY.x} htmlFor="prop-x">
                <NumberField id="prop-x" data-testid="prop-x" label={COPY.x} value={node.x} onChange={(x) => onChange(node.id, { x })} />
              </Field>
              <Field label={COPY.y} htmlFor="prop-y">
                <NumberField id="prop-y" data-testid="prop-y" label={COPY.y} value={node.y} onChange={(y) => onChange(node.id, { y })} />
              </Field>
              <Field label={COPY.width} htmlFor="prop-w">
                <NumberField
                  id="prop-w"
                  data-testid="prop-w"
                  min={0}
                  label={COPY.widthFull}
                  value={node.width}
                  readOnlyHint={node.type === "text" && !wrapsText(node) ? COPY.textSizeFromFont : undefined}
                  onChange={(width) => onChange(node.id, { width })}
                />
              </Field>
              <Field label={COPY.height} htmlFor="prop-h">
                <NumberField
                  id="prop-h"
                  data-testid="prop-h"
                  min={0}
                  label={COPY.heightFull}
                  value={node.height}
                  readOnlyHint={
                    node.type !== "text" ? undefined : wrapsText(node) ? COPY.textHeightFromLines : COPY.textSizeFromFont
                  }
                  onChange={(height) => onChange(node.id, { height })}
                />
              </Field>
              <Field label="°" htmlFor="prop-rot">
                <NumberField
                  id="prop-rot"
                  data-testid="prop-rotation"
                  label={COPY.rotation}
                  value={node.rotation}
                  onChange={(rotation) => onChange(node.id, { rotation })}
                />
              </Field>
              <Field label={COPY.scaleX} htmlFor="prop-sx">
                <NumberField
                  id="prop-sx"
                  data-testid="prop-scale-x"
                  label={COPY.scaleX}
                  value={node.scaleX ?? 1}
                  step={0.05}
                  onChange={(scaleX) => onChange(node.id, { scaleX })}
                />
              </Field>
              <Field label={COPY.scaleY} htmlFor="prop-sy">
                <NumberField
                  id="prop-sy"
                  data-testid="prop-scale-y"
                  label={COPY.scaleY}
                  value={node.scaleY ?? 1}
                  step={0.05}
                  onChange={(scaleY) => onChange(node.id, { scaleY })}
                />
              </Field>
            </div>
          </Section>
          {node.type === "text" ? (
            <Section title={COPY.text}>
              <div className="prop-stack">
                <Field label={COPY.font} htmlFor="prop-font" wide>
                  <TextField
                    id="prop-font"
                    data-testid="prop-font"
                    required
                    autoComplete="off"
                    options={fontOptions}
                    value={node.fontFamily}
                    onCommit={(fontFamily) => onChange(node.id, { fontFamily })}
                  />
                </Field>
                <div className="prop-grid">
                  <Field label={COPY.size} htmlFor="prop-fs">
                    <NumberField
                      id="prop-fs"
                      data-testid="prop-font-size"
                      label={COPY.size}
                      value={node.fontSize}
                      min={DEFAULTS.textFontSizeRange.min}
                      max={DEFAULTS.textFontSizeRange.max}
                      onChange={(fontSize) => onChange(node.id, { fontSize })}
                    />
                  </Field>
                  <Field label={COPY.weight} htmlFor="prop-fw">
                    <NumberField
                      id="prop-fw"
                      data-testid="prop-font-weight"
                      min={1}
                      max={1000}
                      label={COPY.weight}
                      value={node.fontWeight}
                      onChange={(fontWeight) => onChange(node.id, { fontWeight })}
                    />
                  </Field>
                </div>
                <div className="prop-grid">
                  <Field label={COPY.letterSpacing} htmlFor="prop-ls">
                    <NumberField
                      id="prop-ls"
                      data-testid="prop-letter-spacing"
                      label={COPY.letterSpacing}
                      value={node.letterSpacing ?? 0}
                      onChange={(letterSpacing) => onChange(node.id, { letterSpacing })}
                    />
                  </Field>
                  <Field label={COPY.lineHeight} htmlFor="prop-lh">
                    <NumberField
                      id="prop-lh"
                      data-testid="prop-line-height"
                      label={COPY.lineHeight}
                      step={0.05}
                      min={0.5}
                      value={node.lineHeight ?? 1.2}
                      onChange={(lineHeight) => onChange(node.id, { lineHeight })}
                    />
                  </Field>
                </div>
                <Field label={COPY.textResize} htmlFor="prop-text-resize" wide>
                  <div className="segmented" id="prop-text-resize" role="group" aria-label={COPY.textResize}>
                    {(
                      [
                        ["auto-width", COPY.autoWidth],
                        ["fixed-width", COPY.fixedWidth],
                      ] as const
                    ).map(([mode, label]) => {
                      const active = (node.textAutoResize ?? "auto-width") === mode;
                      return (
                        <button
                          key={mode}
                          type="button"
                          data-testid={`prop-${mode}`}
                          className={active ? "active" : undefined}
                          aria-pressed={active}
                          onClick={() => {
                            if (!active) onChange(node.id, { textAutoResize: mode });
                          }}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                </Field>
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
          <Section title={COPY.appearance}>
            <div className="prop-grid">
              <Field label="%" htmlFor="prop-op" wide>
                <NumberField
                  id="prop-op"
                  data-testid="prop-opacity"
                  percent
                  label={COPY.opacity}
                  value={node.opacity}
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
                <option value="normal">{COPY.normal}</option>
                <option value="multiply">{COPY.multiply}</option>
                <option value="screen">{COPY.screen}</option>
                <option value="overlay">{COPY.overlay}</option>
                <option value="darken">{COPY.darken}</option>
                <option value="lighten">{COPY.lighten}</option>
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
                  <NumberField
                    id="prop-sw"
                    data-testid="prop-stroke-width"
                    min={0}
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
                  <NumberField
                    id="prop-outline-w"
                    data-testid="prop-outline-width"
                    min={0}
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
                    <NumberField
                      id="prop-outline-dw"
                      data-testid="prop-outline-detail-width"
                      min={0}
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
                  {COPY.vectorStats(vectorizeStats.paths, vectorizeStats.chars)}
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
                  <NumberField
                    id="prop-img-r"
                    data-testid="prop-image-radius"
                    min={0}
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
                  <NumberField
                    id="prop-r"
                    data-testid="prop-radius"
                    min={0}
                    label={COPY.radius}
                    value={node.cornerRadius}
                    onChange={(cornerRadius) => onChange(node.id, { cornerRadius })}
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
                <TextField
                  id="frame-name"
                  data-testid="frame-name"
                  data-doc-content
                  required
                  value={frame.name}
                  onCommit={(name) => onFrameChange({ name })}
                />
              </Field>
              <div className="prop-grid">
                <Field label={COPY.width} htmlFor="frame-w">
                  <NumberField
                    id="frame-w"
                    data-testid="frame-width"
                    min={1}
                    label={COPY.widthFull}
                    value={frame.width}
                    onChange={(width) => onFrameChange({ width })}
                  />
                </Field>
                <Field label={COPY.height} htmlFor="frame-h">
                  <NumberField
                    id="frame-h"
                    data-testid="frame-height"
                    min={1}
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

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="prop-section">
      <h3>{title}</h3>
      {children}
    </section>
  );
}

export function Field({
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

export type { Paint };
