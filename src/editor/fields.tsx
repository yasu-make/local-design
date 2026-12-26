import { ActiveEditor } from "./activeEditor";
import { createContext, memo, useContext, useEffect, useEffectEvent, useId, useRef, useState } from "react";
import type { InputHTMLAttributes, KeyboardEvent, RefObject } from "react";
import { COPY } from "./copy";
import { SCRUB_THRESHOLD, clamp, decimalsOf, scrubDelta, scrubMove, scrubValue, type ScrubRange } from "./scrub";

/** Where a field says why it did not take a value (the status bar). */
export const ReportContext = createContext<(message: string) => void>(() => undefined);

/** Each gesture owns its finish callback. Late cleanup cannot end another field's preview. */
type FinishDraft = (keep: boolean) => void;
export const ScrubContext = createContext<() => FinishDraft>(() => () => {});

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

/** A pick from a datalist: Chrome sends a plain Event, Safari an InputEvent of insertReplacementText. */
const isListPick = (event: Event) => !(event instanceof InputEvent) || event.inputType === "insertReplacementText";

const Suggestions = memo(function Suggestions({ id, options }: { id: string; options: string[] }) {
  return (
    <datalist id={id}>
      {options.map((option) => (
        <option key={option} value={option} />
      ))}
    </datalist>
  );
});

/** Text field that commits once (layer and frame names, colors, fonts). */
export function TextField({
  value,
  onCommit,
  required = false,
  options,
  onKeyDown,
  onBlur,
  ...rest
}: InputProps & {
  value: string;
  onCommit: (value: string) => void;
  /** An empty draft goes back to the value and says why. */
  required?: boolean;
  /** Suggestions; picking one commits at once, and any other text can still be typed. */
  options?: string[];
}) {
  const report = useContext(ReportContext);
  const { draft, type, end, drop } = useDraft(onCommit);
  const listId = useId();
  const finish = () => {
    if (draft === null) return;
    const to = end();
    if (required && draft.trim() === "") report(COPY.emptyName);
    else if (draft !== value) to(draft);
  };
  const input = (
    <input
      {...rest}
      list={options ? listId : undefined}
      data-draft={draft !== null}
      value={draft ?? value}
      onChange={(event) => {
        const text = event.target.value;
        if (options?.includes(text) && isListPick(event.nativeEvent)) {
          const to = end();
          if (text !== value) to(text);
          return;
        }
        type(text);
      }}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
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
  return options ? (
    <>
      {input}
      <Suggestions id={listId} options={options} />
    </>
  ) : (
    input
  );
}

/**
 * Number field. Typing is a draft until Enter or blur, then commits once; an empty draft goes back to the value,
 * and an out-of-range one goes back and says why. Arrow keys, the wheel and steppers commit each step.
 * Dragging its label left or right changes the value (see useLabelScrub).
 */
export function NumberField({
  label,
  value,
  step = 1,
  percent = false,
  min = percent ? 0 : undefined,
  max = percent ? 100 : undefined,
  readOnlyHint,
  mixed = false,
  onChange,
  ...rest
}: Omit<InputProps, "min" | "max" | "step"> & {
  label: string;
  value: number;
  /** In shown units, as are min and max. */
  step?: number;
  min?: number;
  max?: number;
  /** The value is 0–1 and the field shows it as 0–100 (the default range). */
  percent?: boolean;
  /** Shown as a read-only field with this tooltip. */
  readOnlyHint?: string;
  /** The selected nodes differ: the field is empty and says "Mixed"; steps and drags start from `value`. */
  mixed?: boolean;
  onChange: (value: number) => void;
}) {
  const report = useContext(ReportContext);
  const commitShown = (next: number) => onChange(percent ? next / 100 : next);
  const { draft, type, end, drop } = useDraft(commitShown);
  const shown = !Number.isFinite(value) ? 0 : percent ? Number((value * 100).toPrecision(12)) : value;
  const inRange = (next: number) => (min === undefined || next >= min) && (max === undefined || next <= max);
  const send = (next: number) => {
    const to = end();
    if (!Number.isFinite(next) || (next === shown && !mixed)) return;
    if (inRange(next)) to(next);
    else report(COPY.outOfRange(label, min, max));
  };
  const parse = (text: string) => (text.trim() === "" ? NaN : Number(text));
  const decimals = decimalsOf(step);
  const onKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter" && draft !== null) send(parse(draft));
    if (event.key === "Escape") drop();
    if ((event.key === "ArrowUp" || event.key === "ArrowDown") && readOnlyHint === undefined) {
      event.preventDefault();
      const typed = draft === null ? NaN : parse(draft);
      const base = Number.isFinite(typed) && inRange(typed) ? typed : shown;
      const next = Number((base + (event.key === "ArrowUp" ? step : -step)).toFixed(decimals));
      // A step past the range stays at the edge.
      send(clamp(next, { min, max }));
    }
  };
  const input = useRef<HTMLInputElement>(null);
  useLabelScrub(input, readOnlyHint === undefined && !rest.disabled, { value: shown, step, min, max, send: commitShown });
  return (
    <input
      {...rest}
      ref={input}
      type="number"
      step={step}
      min={min}
      max={max}
      aria-label={label}
      readOnly={readOnlyHint !== undefined}
      title={readOnlyHint}
      data-draft={draft !== null}
      value={draft ?? (mixed ? "" : shown)}
      placeholder={mixed ? COPY.mixed : rest.placeholder}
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

/** Native color pickers emit input continuously and change when the choice is accepted. */
export function ColorInput({ value, onCommit, ...rest }: InputProps & {
  value: string;
  onCommit: (value: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const commit = useEffectEvent(() => onCommit(input.current!.value));
  useEffect(() => {
    const el = input.current!;
    const change = () => commit();
    el.addEventListener("change", change);
    return () => el.removeEventListener("change", change);
  }, []);
  useEffect(() => { input.current!.value = value; }, [value]);
  return <input {...rest} ref={input} type="color" defaultValue={value} />;
}

function usePropertyDraft() {
  const begin = useContext(ScrubContext);
  const active = useRef<{ start: string; end: FinishDraft } | null>(null);
  useEffect(() => () => { active.current?.end(false); }, []);
  return {
    begin(value: string) {
      active.current ??= { start: value, end: begin() };
    },
    finish(value?: string) {
      const draft = active.current;
      active.current = null;
      draft?.end(value !== undefined && value !== draft.start);
    },
  };
}

export function ContentField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const draft = usePropertyDraft();
  return <textarea id="prop-content" data-testid="prop-content" data-doc-content
    rows={Math.min(6, Math.max(1, value.split("\n").length))}
    value={value}
    onChange={event => {
      draft.begin(value);
      onChange(event.target.value);
    }}
    onBlur={event => draft.finish(event.currentTarget.value)}
    onKeyDown={event => { if (event.key === "Escape" && !event.nativeEvent.isComposing) draft.finish(); }}
  />;
}

export function AdjustmentSlider({ onChange, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  const draft = usePropertyDraft();
  const cancelled = useRef(false);
  return <input {...props} type="range"
    onPointerDown={event => {
      if (event.button !== 0 || !event.isPrimary) return;
      event.currentTarget.focus();
      cancelled.current = false;
      draft.begin(event.currentTarget.value);
      event.currentTarget.setPointerCapture(event.pointerId);
    }}
    onChange={event => { if (!cancelled.current) onChange?.(event); }}
    onPointerUp={event => { if (event.isPrimary) draft.finish(event.currentTarget.value); }}
    onPointerCancel={() => draft.finish()}
    onLostPointerCapture={() => {
      cancelled.current = false;
      draft.finish();
    }}
    onKeyDown={event => {
      if (event.key === "Escape" && event.currentTarget.matches(":active")) {
        cancelled.current = true;
        draft.finish();
      }
    }}
  />;
}

type ScrubField = ScrubRange & { value: number; send: (value: number) => void };

/**
 * Dragging a field's label (its `for` label or the label around it) changes the value: a live preview, kept as one
 * undo step on release. A press that moves less than SCRUB_THRESHOLD is a click and focuses the input as before.
 * Escape and pointercancel put the value back. Once the press becomes a drag the label asks for the pointer lock, so
 * the value keeps changing at the window edge (movementX); without the lock it follows clientX. Losing the lock
 * mid-drag (the browser's Escape) puts the value back too.
 */
function useLabelScrub(input: RefObject<HTMLInputElement | null>, enabled: boolean, field: ScrubField) {
  const scrub = useContext(ScrubContext);
  const active = useContext(ActiveEditor);
  const latest = useRef({ ...field, scrub });
  latest.current = { ...field, scrub };
  useEffect(() => {
    if (!active || !enabled) return;
    const labels = [...(input.current?.labels ?? [])];
    type Drag = {
      label: HTMLLabelElement;
      pointerId: number;
      downX: number;
      lastX: number;
      start: number;
      raw: number;
      sent: number;
      state: "pressed" | "dragging" | "cancelled";
      /** The pointer lock was asked for; it may still be refused. */
      lockAsked: boolean;
      end?: FinishDraft;
    };
    let drag: Drag | null = null;
    const hasLock = (d: Drag) => document.pointerLockElement === d.label;
    const swallowClick = (event: MouseEvent) => {
      event.preventDefault();
      event.stopPropagation();
    };
    const unlock = (d: Drag) => {
      if (hasLock(d)) document.exitPointerLock();
    };
    const release = (d: Drag) => {
      if (d.label.hasPointerCapture(d.pointerId)) d.label.releasePointerCapture(d.pointerId);
      unlock(d);
      document.body.classList.remove("scrubbing");
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("keydown", onKeyDown, true);
    };
    const revert = (d: Drag) => {
      d.end?.(false);
      d.state = "cancelled";
      unlock(d);
      document.body.classList.remove("scrubbing");
    };
    const lockPointer = (d: Drag) => {
      d.lockAsked = true;
      // Older browsers return nothing, newer ones a promise; a refusal leaves the drag on clientX.
      try {
        const asked: unknown = d.label.requestPointerLock();
        if (asked instanceof Promise) asked.catch(() => {});
      } catch {
        // Not allowed here.
      }
    };
    const onDown = (event: PointerEvent) => {
      if (event.button !== 0 || !event.isPrimary || drag || input.current?.contains(event.target as Node)) return;
      const label = event.currentTarget as HTMLLabelElement;
      label.setPointerCapture(event.pointerId);
      drag = {
        label,
        pointerId: event.pointerId,
        downX: event.clientX,
        lastX: event.clientX,
        start: 0,
        raw: 0,
        sent: 0,
        state: "pressed",
        lockAsked: false,
      };
      // On the window: the pointer lock takes the pointer capture away, and the release must still end the drag.
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onCancel);
    };
    function onMove(event: PointerEvent) {
      const d = drag;
      if (!d || event.pointerId !== d.pointerId || d.state === "cancelled") return;
      if (d.state === "pressed") {
        if (Math.abs(event.clientX - d.downX) < SCRUB_THRESHOLD) return;
        d.state = "dragging";
        d.start = d.raw = d.sent = latest.current.value;
        d.end = latest.current.scrub();
        document.body.classList.add("scrubbing");
        window.addEventListener("keydown", onKeyDown, true);
        lockPointer(d);
      }
      d.raw = scrubMove(d.raw, scrubDelta(event, d.lastX, hasLock(d)), event, latest.current);
      d.lastX = event.clientX;
      const next = scrubValue(d.raw, event, latest.current);
      if (next === d.sent) return;
      d.sent = next;
      latest.current.send(next);
    }
    function onUp(event: PointerEvent) {
      const d = drag;
      if (!d || event.pointerId !== d.pointerId) return;
      drag = null;
      release(d);
      if (d.state === "pressed") return;
      if (d.state === "dragging") d.end?.(d.sent !== d.start);
      // The click that follows a drag must not focus the input.
      d.label.addEventListener("click", swallowClick, { capture: true, once: true });
      setTimeout(() => d.label.removeEventListener("click", swallowClick, { capture: true }));
    }
    function onCancel(event: PointerEvent) {
      const d = drag;
      if (!d || event.pointerId !== d.pointerId) return;
      drag = null;
      release(d);
      if (d.state === "dragging") revert(d);
    }
    const onLostCapture = (event: PointerEvent) => {
      // Taking the pointer lock releases the capture; the drag goes on.
      if (!drag?.lockAsked) onCancel(event);
    };
    function onLockChange() {
      // A lock that comes after its drag ended (a quick release) is let go at once.
      const locked = labels.find((label) => document.pointerLockElement === label);
      if (locked && drag?.label !== locked) document.exitPointerLock();
      // The lock went away by itself (the browser's Escape, a lost focus): as with Escape, the value goes back.
      if (drag?.state === "dragging" && drag.lockAsked && !hasLock(drag)) revert(drag);
    }
    function onKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key !== "Escape" || drag?.state !== "dragging") return;
      event.preventDefault();
      event.stopPropagation();
      revert(drag);
    }
    for (const label of labels) {
      label.classList.add("scrub");
      label.addEventListener("pointerdown", onDown);
      label.addEventListener("lostpointercapture", onLostCapture);
    }
    if (labels.length > 0) document.addEventListener("pointerlockchange", onLockChange);
    return () => {
      document.removeEventListener("pointerlockchange", onLockChange);
      for (const label of labels) {
        label.classList.remove("scrub");
        label.removeEventListener("pointerdown", onDown);
        label.removeEventListener("lostpointercapture", onLostCapture);
      }
      if (!drag) return;
      release(drag);
      if (drag.state === "dragging") revert(drag);
    };
  }, [active, enabled, input]);
}
