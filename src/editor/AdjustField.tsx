import { AdjustmentSlider } from "./fields";
import type { ColorAdjust } from "../core/types";
import { COPY } from "./copy";
import { ColorRow } from "./PaintField";

interface Props {
  value: ColorAdjust | null;
  onChange: (adjust: ColorAdjust | null) => void;
}

const SLIDERS = [
  { key: "brightness", label: COPY.brightness, min: -1, max: 1, step: 0.05 },
  { key: "contrast", label: COPY.contrast, min: -1, max: 1, step: 0.05 },
  { key: "saturation", label: COPY.saturation, min: -1, max: 1, step: 0.05 },
  { key: "hue", label: COPY.hue, min: -180, max: 180, step: 1 },
] as const;

/** Color grading for one node: four sliders plus a tint color and amount. */
export function AdjustField({ value, onChange }: Props) {
  const current = value ?? {};
  const set = (patch: Partial<ColorAdjust>) => {
    const next = { ...current, ...patch };
    const empty = !next.brightness && !next.contrast && !next.saturation && !next.hue && !(next.tint && next.tint.amount > 0);
    onChange(empty ? null : next);
  };
  return (
    <div className="prop-stack">
      {SLIDERS.map((slider) => (
        <label key={slider.key} className="field labeled">
          <span>{slider.label}</span>
          <AdjustmentSlider
            data-testid={`prop-adjust-${slider.key}`}
            min={slider.min}
            max={slider.max}
            step={slider.step}
            value={current[slider.key] ?? 0}
            onChange={(event) => set({ [slider.key]: Number(event.target.value) })}
          />
        </label>
      ))}
      <ColorRow
        id="prop-adjust-tint"
        testId="prop-adjust-tint"
        value={current.tint?.color ?? "#ffffff"}
        onChange={(color) => {
          if (typeof color === "string") set({ tint: { color, amount: current.tint?.amount ?? 0.3 } });
        }}
      />
      <label className="field labeled">
        <span>{COPY.tintAmount}</span>
        <AdjustmentSlider
          data-testid="prop-adjust-tint-amount"
          min={0}
          max={1}
          step={0.05}
          value={current.tint?.amount ?? 0}
          onChange={(event) =>
            set({ tint: { color: current.tint?.color ?? "#ffffff", amount: Number(event.target.value) } })
          }
        />
      </label>
    </div>
  );
}
