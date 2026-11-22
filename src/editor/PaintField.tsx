import type { LinearGradient, Paint, RadialGradient } from "../core/types";
import { isLinearGradient, isRadialGradient, isSolidPaint } from "../core/paint";
import { COPY } from "./copy";

interface Props {
  id: string;
  testId: string;
  value: Paint;
  onChange: (value: Paint) => void;
}

type Kind = "none" | "solid" | "linear" | "radial";

function kindOf(paint: Paint): Kind {
  if (paint === null) return "none";
  if (isLinearGradient(paint)) return "linear";
  if (isRadialGradient(paint)) return "radial";
  return "solid";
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
            else onChange(isRadialGradient(value) ? value : defaultRadial());
          }}
        >
          <option value="none">{COPY.fillNone}</option>
          <option value="solid">{COPY.fillSolid}</option>
          <option value="linear">{COPY.fillLinear}</option>
          <option value="radial">{COPY.fillRadial}</option>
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
