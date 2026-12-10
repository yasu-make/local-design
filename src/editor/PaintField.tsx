import type { LinearGradient, NoisePaint, Paint, PatternPaint, RadialGradient } from "../core/types";
import { isLinearGradient, isNoisePaint, isPatternPaint, isRadialGradient, isSolidPaint, paintBaseColor } from "../core/paint";
import { COPY } from "./copy";
import { NumberField, TextField } from "./fields";

interface Props {
  id: string;
  testId: string;
  value: Paint;
  /** The selected nodes have different paints: a color typed here, or a type picked, goes to all of them. */
  mixed?: boolean;
  onChange: (value: Paint) => void;
}

type Kind = "none" | "solid" | "linear" | "radial" | "pattern" | "noise" | "mixed";

function kindOf(paint: Paint): Kind {
  if (paint === null) return "none";
  if (isLinearGradient(paint)) return "linear";
  if (isRadialGradient(paint)) return "radial";
  if (isPatternPaint(paint)) return "pattern";
  if (isNoisePaint(paint)) return "noise";
  return "solid";
}

function defaultPattern(base: string | null): PatternPaint {
  return { type: "pattern", kind: "dots", color: "#1B1033", background: base ?? "#FFFFFF", size: 12 };
}

function defaultNoise(base: string | null): NoisePaint {
  return { type: "noise", color: base ?? "#808080", amount: 0.35, scale: 2 };
}

function defaultLinear(): LinearGradient {
  return {
    type: "linear",
    angle: 90,
    stops: [
      { offset: 0, color: "#4A90D9" },
      { offset: 1, color: "#1B4F8A" },
    ],
  };
}

function defaultRadial(): RadialGradient {
  return {
    type: "radial",
    cx: 0.35,
    cy: 0.3,
    r: 0.7,
    stops: [
      { offset: 0, color: "#9BD0FF" },
      { offset: 1, color: "#1B4F8A" },
    ],
  };
}

export function PaintField({ id, testId, value, mixed = false, onChange }: Props) {
  const kind = mixed ? "mixed" : kindOf(value);
  return (
    <div className="prop-stack">
      <div className="field labeled wide">
        <label htmlFor={`${id}-kind`}>{COPY.fillType}</label>
        <select
          id={`${id}-kind`}
          data-testid={`${testId}-kind`}
          value={kind}
          onChange={(event) => {
            const next = event.target.value as Kind;
            if (next === "none") onChange(null);
            else if (next === "solid") onChange(isSolidPaint(value) ? value : "#4A90D9");
            else if (next === "linear") onChange(isLinearGradient(value) ? value : defaultLinear());
            else if (next === "pattern") onChange(isPatternPaint(value) ? value : defaultPattern(paintBaseColor(value)));
            else if (next === "noise") onChange(isNoisePaint(value) ? value : defaultNoise(paintBaseColor(value)));
            else onChange(isRadialGradient(value) ? value : defaultRadial());
          }}
        >
          {mixed ? (
            <option value="mixed" disabled>
              {COPY.mixed}
            </option>
          ) : null}
          <option value="none">{COPY.fillNone}</option>
          <option value="solid">{COPY.fillSolid}</option>
          <option value="linear">{COPY.fillLinear}</option>
          <option value="radial">{COPY.fillRadial}</option>
          <option value="pattern">{COPY.fillPattern}</option>
          <option value="noise">{COPY.fillNoise}</option>
        </select>
      </div>
      {kind === "solid" && isSolidPaint(value) ? (
        <ColorRow id={id} testId={testId} value={value} onChange={onChange} />
      ) : null}
      {mixed ? <ColorRow id={id} testId={testId} value={null} placeholder={COPY.mixed} onChange={onChange} /> : null}
      {kind === "linear" && isLinearGradient(value) ? (
        <>
          <div className="prop-grid">
            <label className="field labeled">
              <span>{COPY.angle}</span>
              <NumberField
                data-testid={`${testId}-angle`}
                label={COPY.angle}
                value={value.angle ?? 0}
                onChange={(angle) => onChange({ ...value, angle })}
              />
            </label>
          </div>
          <StopsEditor testId={testId} stops={value.stops} onChange={(stops) => onChange({ ...value, stops })} />
        </>
      ) : null}
      {kind === "pattern" && isPatternPaint(value) ? (
        <>
          <div className="prop-grid">
            <label className="field labeled">
              <span>{COPY.patternKind}</span>
              <select
                data-testid={`${testId}-pattern-kind`}
                value={value.kind}
                onChange={(event) => onChange({ ...value, kind: event.target.value as PatternPaint["kind"] })}
              >
                <option value="dots">{COPY.patternDots}</option>
                <option value="lines">{COPY.patternLines}</option>
                <option value="grid">{COPY.patternGrid}</option>
              </select>
            </label>
            <label className="field labeled">
              <span>{COPY.size}</span>
              <NumberField
                data-testid={`${testId}-pattern-size`}
                label={COPY.size}
                min={1}
                max={2000}
                value={value.size ?? 12}
                onChange={(size) => onChange({ ...value, size })}
              />
            </label>
            <label className="field labeled">
              <span>{COPY.angle}</span>
              <NumberField
                data-testid={`${testId}-pattern-angle`}
                label={COPY.angle}
                value={value.angle ?? 45}
                onChange={(angle) => onChange({ ...value, angle })}
              />
            </label>
          </div>
          <ColorRow id={`${id}-mark`} testId={`${testId}-pattern-color`} value={value.color} onChange={(color) => color && onChange({ ...value, color })} />
          <ColorRow
            id={`${id}-bg`}
            testId={`${testId}-pattern-background`}
            value={value.background ?? null}
            onChange={(background) => onChange({ ...value, background })}
          />
        </>
      ) : null}
      {kind === "noise" && isNoisePaint(value) ? (
        <>
          <ColorRow id={id} testId={`${testId}-noise-color`} value={value.color} onChange={(color) => color && onChange({ ...value, color })} />
          <div className="prop-grid">
            <label className="field labeled">
              <span>{COPY.noiseAmount}</span>
              <NumberField
                data-testid={`${testId}-noise-amount`}
                label={COPY.noiseAmount}
                step={0.05}
                min={0}
                max={1}
                value={value.amount ?? 0.35}
                onChange={(amount) => onChange({ ...value, amount })}
              />
            </label>
            <label className="field labeled">
              <span>{COPY.noiseScale}</span>
              <NumberField
                data-testid={`${testId}-noise-scale`}
                label={COPY.noiseScale}
                step={0.5}
                min={0.5}
                max={500}
                value={value.scale ?? 2}
                onChange={(scale) => onChange({ ...value, scale })}
              />
            </label>
          </div>
        </>
      ) : null}
      {kind === "radial" && isRadialGradient(value) ? (
        <>
          <div className="prop-grid">
            <label className="field labeled">
              <span>{COPY.centerX}</span>
              <NumberField
                data-testid={`${testId}-cx`}
                label={COPY.centerX}
                step={0.05}
                value={value.cx ?? 0.5}
                onChange={(cx) => onChange({ ...value, cx })}
              />
            </label>
            <label className="field labeled">
              <span>{COPY.centerY}</span>
              <NumberField
                data-testid={`${testId}-cy`}
                label={COPY.centerY}
                step={0.05}
                value={value.cy ?? 0.5}
                onChange={(cy) => onChange({ ...value, cy })}
              />
            </label>
            <label className="field labeled wide">
              <span>{COPY.radius}</span>
              <NumberField
                data-testid={`${testId}-r`}
                label={COPY.radius}
                step={0.05}
                min={0}
                value={value.r ?? 0.5}
                onChange={(r) => onChange({ ...value, r })}
              />
            </label>
          </div>
          <StopsEditor testId={testId} stops={value.stops} onChange={(stops) => onChange({ ...value, stops })} />
        </>
      ) : null}
    </div>
  );
}

function StopsEditor({
  testId,
  stops,
  onChange,
}: {
  testId: string;
  stops: Array<{ offset: number; color: string }>;
  onChange: (stops: Array<{ offset: number; color: string }>) => void;
}) {
  return (
    <div className="prop-stack">
      {stops.map((stop, index) => (
        <div key={index} className="stop-row">
          <NumberField
            label={COPY.stopOffset}
            step={0.05}
            min={0}
            max={1}
            data-testid={`${testId}-stop-offset-${index}`}
            value={stop.offset}
            onChange={(offset) => onChange(stops.map((item, i) => (i === index ? { ...item, offset } : item)))}
          />
          <ColorRow
            id={`${testId}-stop-${index}`}
            testId={`${testId}-stop-${index}`}
            value={stop.color}
            onChange={(color) => {
              if (typeof color !== "string") return;
              onChange(stops.map((item, i) => (i === index ? { ...item, color } : item)));
            }}
          />
          {stops.length > 2 ? (
            <button type="button" className="text-btn" onClick={() => onChange(stops.filter((_, i) => i !== index))}>
              {COPY.remove}
            </button>
          ) : null}
        </div>
      ))}
      <button
        type="button"
        data-testid={`${testId}-add-stop`}
        onClick={() => onChange([...stops, { offset: 1, color: "#ffffff" }])}
      >
        {COPY.addStop}
      </button>
    </div>
  );
}

export function ColorRow({
  id,
  testId,
  value,
  placeholder = COPY.none,
  onChange,
}: {
  id: string;
  testId: string;
  value: string | null;
  placeholder?: string;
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
      <TextField
        id={id}
        data-testid={testId}
        value={value ?? ""}
        placeholder={placeholder}
        onCommit={(text) => onChange(text.trim() === "" ? null : text.trim())}
      />
    </span>
  );
}
