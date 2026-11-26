import type { LinearGradient, NoisePaint, Paint, PatternPaint, RadialGradient } from "../core/types";
import { isLinearGradient, isNoisePaint, isPatternPaint, isRadialGradient, isSolidPaint, paintBaseColor } from "../core/paint";
import { COPY } from "./copy";

interface Props {
  id: string;
  testId: string;
  value: Paint;
  onChange: (value: Paint) => void;
}

type Kind = "none" | "solid" | "linear" | "radial" | "pattern" | "noise";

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

export function PaintField({ id, testId, value, onChange }: Props) {
  const kind = kindOf(value);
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
      {kind === "linear" && isLinearGradient(value) ? (
        <>
          <div className="prop-grid">
            <label className="field labeled">
              <span>{COPY.angle}</span>
              <input
                data-testid={`${testId}-angle`}
                type="number"
                value={value.angle ?? 0}
                onChange={(event) => onChange({ ...value, angle: Number(event.target.value) })}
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
              <input
                data-testid={`${testId}-pattern-size`}
                type="number"
                min={1}
                value={value.size ?? 12}
                onChange={(event) => onChange({ ...value, size: Math.max(1, Number(event.target.value)) })}
              />
            </label>
            <label className="field labeled">
              <span>{COPY.angle}</span>
              <input
                data-testid={`${testId}-pattern-angle`}
                type="number"
                value={value.angle ?? 45}
                onChange={(event) => onChange({ ...value, angle: Number(event.target.value) })}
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
              <input
                data-testid={`${testId}-noise-amount`}
                type="number"
                step={0.05}
                min={0}
                max={1}
                value={value.amount ?? 0.35}
                onChange={(event) => onChange({ ...value, amount: Math.min(1, Math.max(0, Number(event.target.value))) })}
              />
            </label>
            <label className="field labeled">
              <span>{COPY.noiseScale}</span>
              <input
                data-testid={`${testId}-noise-scale`}
                type="number"
                step={0.5}
                min={0.5}
                value={value.scale ?? 2}
                onChange={(event) => onChange({ ...value, scale: Math.max(0.5, Number(event.target.value)) })}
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
              <input
                data-testid={`${testId}-cx`}
                type="number"
                step={0.05}
                value={value.cx ?? 0.5}
                onChange={(event) => onChange({ ...value, cx: Number(event.target.value) })}
              />
            </label>
            <label className="field labeled">
              <span>{COPY.centerY}</span>
              <input
                data-testid={`${testId}-cy`}
                type="number"
                step={0.05}
                value={value.cy ?? 0.5}
                onChange={(event) => onChange({ ...value, cy: Number(event.target.value) })}
              />
            </label>
            <label className="field labeled wide">
              <span>{COPY.radius}</span>
              <input
                data-testid={`${testId}-r`}
                type="number"
                step={0.05}
                value={value.r ?? 0.5}
                onChange={(event) => onChange({ ...value, r: Number(event.target.value) })}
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
          <input
            type="number"
            step={0.05}
            min={0}
            max={1}
            data-testid={`${testId}-stop-offset-${index}`}
            value={stop.offset}
            onChange={(event) => {
              const next = stops.map((item, i) => (i === index ? { ...item, offset: Number(event.target.value) } : item));
              onChange(next);
            }}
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
