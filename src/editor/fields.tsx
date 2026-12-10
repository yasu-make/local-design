import { createContext, useContext, useRef, useState } from "react";
import type { InputHTMLAttributes, KeyboardEvent } from "react";
import { COPY } from "./copy";

/** Where a field says why it did not take a value (the status bar). */
export const ReportContext = createContext<(message: string) => void>(() => undefined);

/**
 * Typing is a draft until Enter or blur, then commits once to the target it was typed for (the selection can
 * change, and rerender the field for another node, before blur). Escape drops the draft.
 */
function useDraft<T>(commit: (value: T) => void) {
  const [draft, setDraft] = useState<string | null>(null);
  const target = useRef(commit);
  return {
    draft,
    type(text: string) {
      if (draft === null) target.current = commit;
      setDraft(text);
    },
    /** The commit for the current draft, or the latest one when there is no draft. */
    end(): (value: T) => void {
      const to = draft === null ? commit : target.current;
      setDraft(null);
      return to;
    },
    drop() {
      setDraft(null);
    },
  };
}

type InputProps = Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange">;

/** Text field that commits once (layer and frame names, colors, fonts). */
export function TextField({
  value,
  onCommit,
  required = false,
  onKeyDown,
  onBlur,
  ...rest
}: InputProps & {
  value: string;
  onCommit: (value: string) => void;
  /** An empty draft goes back to the value and says why. */
  required?: boolean;
}) {
  const report = useContext(ReportContext);
  const { draft, type, end, drop } = useDraft(onCommit);
  const finish = () => {
    if (draft === null) return;
    const to = end();
    if (required && draft.trim() === "") report(COPY.emptyName);
    else if (draft !== value) to(draft);
  };
  return (
    <input
      {...rest}
      value={draft ?? value}
      onChange={(event) => type(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === "Enter") finish();
        if (event.key === "Escape") drop();
        onKeyDown?.(event);
      }}
      onBlur={(event) => {
        finish();
        onBlur?.(event);
      }}
    />
  );
}

/**
 * Number field. Typing is a draft until Enter or blur, then commits once; an empty draft goes back to the value,
 * and an out-of-range one goes back and says why. Arrow keys, the wheel and steppers commit each step.
 */
export function NumberField({
  label,
  value,
  step = 1,
  min,
  max,
  readOnlyHint,
  onChange,
  ...rest
}: Omit<InputProps, "min" | "max" | "step"> & {
  label: string;
  value: number;
  step?: number;
  min?: number;
  max?: number;
  /** Shown as a read-only field with this tooltip. */
  readOnlyHint?: string;
  onChange: (value: number) => void;
}) {
  const report = useContext(ReportContext);
  const { draft, type, end, drop } = useDraft(onChange);
  const shown = Number.isFinite(value) ? value : 0;
  const inRange = (next: number) => (min === undefined || next >= min) && (max === undefined || next <= max);
  const send = (next: number) => {
    const to = end();
    if (!Number.isFinite(next) || next === shown) return;
    if (inRange(next)) to(next);
    else report(COPY.outOfRange(label, min, max));
  };
  const parse = (text: string) => (text.trim() === "" ? NaN : Number(text));
  const decimals = String(step).split(".")[1]?.length ?? 0;
  const onKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter" && draft !== null) send(parse(draft));
    if (event.key === "Escape") drop();
    if ((event.key === "ArrowUp" || event.key === "ArrowDown") && readOnlyHint === undefined) {
      event.preventDefault();
      const typed = draft === null ? NaN : parse(draft);
      const base = Number.isFinite(typed) && inRange(typed) ? typed : shown;
      const next = Number((base + (event.key === "ArrowUp" ? step : -step)).toFixed(decimals));
      // A step past the range stays at the edge.
      send(Math.min(max ?? Infinity, Math.max(min ?? -Infinity, next)));
    }
  };
  return (
    <input
      {...rest}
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
        if ((event.nativeEvent as InputEvent).inputType) type(event.target.value);
        else send(parse(event.target.value));
      }}
      onKeyDown={onKey}
      onBlur={() => {
        if (draft !== null) send(parse(draft));
      }}
    />
  );
}
