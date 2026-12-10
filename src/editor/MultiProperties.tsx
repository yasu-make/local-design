import { DEFAULTS } from "../constants";
import { round2 } from "../core/document";
import type { TextNode } from "../core/types";
import type { SelectedItem } from "./Canvas";
import { COPY } from "./copy";
import { NumberField, TextField } from "./fields";
import { PaintField } from "./PaintField";
import { Field, Section } from "./PropertyPanel";
import { selectionBounds } from "./selection";

/** The first node's value, and whether any other node differs. */
function common<N, T>(nodes: N[], read: (node: N) => T): { value: T; mixed: boolean } {
  const values = nodes.map(read);
  const first = JSON.stringify(values[0]);
  return { value: values[0]!, mixed: values.some((value) => JSON.stringify(value) !== first) };
}

/**
 * The right panel for several selected nodes: the values they share (or "Mixed"), and edits that go to all of them
 * as one undo step. X and Y are the selection's bounds and move everything together. No W, H or rotation (仮).
 */
export function MultiProperties({
  items,
  onChange,
  onMove,
}: {
  items: SelectedItem[];
  onChange: (patch: Record<string, unknown>) => void;
  onMove: (axis: "x" | "y", value: number) => void;
}) {
  const nodes = items.map((item) => item.node);
  const bounds = selectionBounds(items)!;
  const opacity = common(nodes, (node) => node.opacity);
  const hasFill = nodes.every(
    (node) => "fill" in node && node.type !== "group" && node.type !== "line" && node.type !== "image",
  );
  const hasStroke = nodes.every((node) => "stroke" in node && node.type !== "group");
  const hasRadius = nodes.every((node) => node.type === "rect" || node.type === "image");
  const texts = nodes.every((node) => node.type === "text") ? (nodes as TextNode[]) : null;
  return (
    <>
      <p className="multi-count" data-testid="multi-count">
        {COPY.nSelected(items.length)}
      </p>
      <Section title={COPY.position}>
        <div className="prop-grid">
          <Field label={COPY.x} htmlFor="prop-x">
            <NumberField
              id="prop-x"
              data-testid="prop-x"
              label={COPY.x}
              value={round2(bounds.minX)}
              onChange={(x) => onMove("x", x)}
            />
          </Field>
          <Field label={COPY.y} htmlFor="prop-y">
            <NumberField
              id="prop-y"
              data-testid="prop-y"
              label={COPY.y}
              value={round2(bounds.minY)}
              onChange={(y) => onMove("y", y)}
            />
          </Field>
        </div>
      </Section>
      <Section title={COPY.appearance}>
        <div className="prop-grid">
          <Field label="%" htmlFor="prop-op" wide>
            <NumberField
              id="prop-op"
              data-testid="prop-opacity"
              percent
              label={COPY.opacity}
              value={opacity.value}
              mixed={opacity.mixed}
              onChange={(value) => onChange({ opacity: value })}
            />
          </Field>
        </div>
      </Section>
      {hasFill ? (
        <Section title={COPY.fill}>
          <PaintField
            id="prop-fill"
            testId="prop-fill"
            {...common(nodes, (node) => ("fill" in node ? node.fill : null))}
            onChange={(fill) => onChange({ fill })}
          />
        </Section>
      ) : null}
      {hasStroke ? (
        <Section title={COPY.stroke}>
          <PaintField
            id="prop-stroke"
            testId="prop-stroke"
            {...common(nodes, (node) => ("stroke" in node ? node.stroke : null))}
            onChange={(stroke) => onChange({ stroke })}
          />
          <div className="prop-grid">
            <Field label={COPY.strokeWidth} htmlFor="prop-sw" wide>
              <NumberField
                id="prop-sw"
                data-testid="prop-stroke-width"
                min={0}
                label={COPY.strokeWidth}
                {...common(nodes, (node) => ("strokeWidth" in node ? node.strokeWidth : 0))}
                onChange={(strokeWidth) => onChange({ strokeWidth })}
              />
            </Field>
          </div>
        </Section>
      ) : null}
      {hasRadius ? (
        <Section title={COPY.corners}>
          <div className="prop-grid">
            <Field label={COPY.radius} htmlFor="prop-r" wide>
              <NumberField
                id="prop-r"
                data-testid="prop-radius"
                min={0}
                label={COPY.radius}
                {...common(nodes, (node) => ("cornerRadius" in node ? (node.cornerRadius ?? 0) : 0))}
                onChange={(cornerRadius) => onChange({ cornerRadius })}
              />
            </Field>
          </div>
        </Section>
      ) : null}
      {texts ? <TextProperties texts={texts} onChange={onChange} /> : null}
    </>
  );
}

/** Font, size, weight and alignment for a selection of texts only. */
function TextProperties({
  texts,
  onChange,
}: {
  texts: TextNode[];
  onChange: (patch: Record<string, unknown>) => void;
}) {
  const font = common(texts, (node) => node.fontFamily);
  const align = common(texts, (node) => node.textAlign ?? "left");
  return (
    <Section title={COPY.text}>
      <div className="prop-stack">
        <Field label={COPY.font} htmlFor="prop-font" wide>
          <TextField
            id="prop-font"
            data-testid="prop-font"
            required
            value={font.mixed ? "" : font.value}
            placeholder={font.mixed ? COPY.mixed : undefined}
            onCommit={(fontFamily) => onChange({ fontFamily })}
          />
        </Field>
        <div className="prop-grid">
          <Field label={COPY.size} htmlFor="prop-fs">
            <NumberField
              id="prop-fs"
              data-testid="prop-font-size"
              label={COPY.size}
              min={DEFAULTS.textFontSizeRange.min}
              max={DEFAULTS.textFontSizeRange.max}
              {...common(texts, (node) => node.fontSize)}
              onChange={(fontSize) => onChange({ fontSize })}
            />
          </Field>
          <Field label={COPY.weight} htmlFor="prop-fw">
            <NumberField
              id="prop-fw"
              data-testid="prop-font-weight"
              min={1}
              max={1000}
              label={COPY.weight}
              {...common(texts, (node) => node.fontWeight)}
              onChange={(fontWeight) => onChange({ fontWeight })}
            />
          </Field>
        </div>
        <Field label={COPY.textAlign} htmlFor="prop-ta" wide>
          <select
            id="prop-ta"
            data-testid="prop-text-align"
            value={align.mixed ? "" : align.value}
            onChange={(event) => onChange({ textAlign: event.target.value })}
          >
            <option value="" disabled>
              {COPY.mixed}
            </option>
            <option value="left">{COPY.textAlignLeft}</option>
            <option value="center">{COPY.textAlignCenter}</option>
            <option value="right">{COPY.textAlignRight}</option>
          </select>
        </Field>
      </div>
    </Section>
  );
}
