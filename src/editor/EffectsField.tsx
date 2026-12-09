import type { Effect } from "../core/types";
import { COPY } from "./copy";
import { NumberField } from "./fields";
import { ColorRow } from "./PaintField";

interface Props {
  value: Effect[];
  onChange: (effects: Effect[]) => void;
}

function defaultEffect(type: Effect["type"]): Effect {
  switch (type) {
    case "dropShadow":
      return { type, x: 0, y: 6, blur: 8, spread: 0, color: "#000000", opacity: 0.45 };
    case "outerGlow":
      return { type, blur: 10, spread: 2, color: "#6EC8FF", opacity: 0.85 };
    case "innerShadow":
      return { type, x: 0, y: 4, blur: 6, spread: 0, color: "#000000", opacity: 0.35 };
    case "innerGlow":
      return { type, blur: 8, spread: 0, color: "#FFFFFF", opacity: 0.55 };
    case "layerBlur":
      return { type, blur: 4 };
    case "outerStroke":
      return { type, width: 8, color: "#1B1033", opacity: 1, join: "round" };
    default: {
      const exhaustive: never = type;
      throw new Error(String(exhaustive));
    }
  }
}

const LABELS: Record<Effect["type"], string> = {
  dropShadow: COPY.dropShadow,
  outerGlow: COPY.outerGlow,
  innerShadow: COPY.innerShadow,
  innerGlow: COPY.innerGlow,
  layerBlur: COPY.layerBlur,
  outerStroke: COPY.outerStroke,
};

export function EffectsField({ value, onChange }: Props) {
  return (
    <div className="prop-stack">
      <select
        data-testid="prop-add-effect"
        defaultValue=""
        onChange={(event) => {
          const type = event.target.value as Effect["type"] | "";
          event.target.value = "";
          if (!type) return;
          onChange([...value, defaultEffect(type)]);
        }}
      >
        <option value="">{COPY.addEffect}</option>
        <option value="dropShadow">{COPY.dropShadow}</option>
        <option value="outerGlow">{COPY.outerGlow}</option>
        <option value="innerShadow">{COPY.innerShadow}</option>
        <option value="innerGlow">{COPY.innerGlow}</option>
        <option value="layerBlur">{COPY.layerBlur}</option>
        <option value="outerStroke">{COPY.outerStroke}</option>
      </select>
      {value.map((effect, index) => (
        <div key={`${effect.type}-${index}`} className="effect-card" data-testid={`prop-effect-${index}`}>
          <div className="effect-head">
            <strong>{LABELS[effect.type]}</strong>
            <button
              type="button"
              className="text-btn"
              onClick={() => onChange(value.filter((_, i) => i !== index))}
            >
              {COPY.remove}
            </button>
          </div>
          <EffectFields
            effect={effect}
            onChange={(next) => onChange(value.map((item, i) => (i === index ? next : item)))}
          />
        </div>
      ))}
    </div>
  );
}

function EffectFields({ effect, onChange }: { effect: Effect; onChange: (effect: Effect) => void }) {
  if (effect.type === "layerBlur") {
    return <Num label={COPY.blur} min={0} value={effect.blur} onChange={(blur) => onChange({ ...effect, blur })} />;
  }
  if (effect.type === "outerStroke") {
    return (
      <div className="prop-stack">
        <Num label={COPY.strokeWidth} min={0} value={effect.width} onChange={(width) => onChange({ ...effect, width })} />
        <ColorRow
          id="fx-color-outerStroke"
          testId="fx-color-outerStroke"
          value={effect.color}
          onChange={(color) => {
            if (typeof color === "string") onChange({ ...effect, color });
          }}
        />
      </div>
    );
  }
  const withColor = effect;
  return (
    <div className="prop-stack">
      {"x" in withColor ? (
        <div className="prop-grid">
          <Num label={COPY.offsetX} value={withColor.x} onChange={(x) => onChange({ ...withColor, x })} />
          <Num label={COPY.offsetY} value={withColor.y} onChange={(y) => onChange({ ...withColor, y })} />
        </div>
      ) : null}
      <div className="prop-grid">
        <Num label={COPY.blur} min={0} value={withColor.blur} onChange={(blur) => onChange({ ...withColor, blur })} />
        {"spread" in withColor ? (
          <Num label={COPY.spread} min={0} value={withColor.spread ?? 0} onChange={(spread) => onChange({ ...withColor, spread })} />
        ) : null}
      </div>
      <ColorRow
        id={`fx-color-${effect.type}`}
        testId={`fx-color-${effect.type}`}
        value={withColor.color}
        onChange={(color) => {
          if (typeof color === "string") onChange({ ...withColor, color });
        }}
      />
      <Num
        caption="%"
        label={COPY.opacity}
        step={0.05}
        min={0}
        max={1}
        value={withColor.opacity ?? 1}
        onChange={(opacity) => onChange({ ...withColor, opacity })}
      />
    </div>
  );
}

function Num({
  caption,
  label,
  ...rest
}: {
  /** Visible label when it differs from the name used in messages. */
  caption?: string;
  label: string;
  value: number;
  step?: number;
  min?: number;
  max?: number;
  onChange: (value: number) => void;
}) {
  return (
    <label className="field labeled">
      <span>{caption ?? label}</span>
      <NumberField label={label} {...rest} />
    </label>
  );
}
