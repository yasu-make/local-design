import { ColorInput } from "./fields";
import { useState } from "react";
import type { StyleUsage } from "../core/style";
import type { DesignNode, StylePatch, StyleTokens, StyleUsePatch } from "../core/types";
import { COPY } from "./copy";

interface Props {
  style: StyleTokens | undefined;
  usage: StyleUsage;
  /** First selected node; bindings apply to every selected id. */
  node: DesignNode | null;
  onStyleChange: (patch: StylePatch) => void;
  onBind: (use: StyleUsePatch) => void;
}

/** `<input type="color">` takes #rrggbb only; keep a token's alpha when it is edited. */
function swatchHex(color: string): string {
  const hex = color.slice(1);
  if (hex.length === 3) return `#${hex[0]}${hex[0]}${hex[1]}${hex[1]}${hex[2]}${hex[2]}`.toLowerCase();
  return `#${hex.slice(0, 6)}`.toLowerCase();
}

function withAlphaOf(previous: string, next: string): string {
  return previous.length === 9 ? `${next}${previous.slice(7)}` : next;
}

function bindable(node: DesignNode): Array<keyof StyleUsePatch> {
  if (node.type === "group") return ["outline", "glow"];
  if (node.type === "line" || node.type === "image") return ["stroke", "outline", "glow"];
  return ["fill", "stroke", "outline", "glow"];
}

const BIND_LABEL: Record<keyof StyleUsePatch, string> = {
  fill: COPY.fill,
  stroke: COPY.stroke,
  outline: COPY.outline,
  glow: COPY.styleGlow,
};

export function StyleSection({ style, usage, node, onStyleChange, onBind }: Props) {
  const [name, setName] = useState("");
  const [color, setColor] = useState("#3366ff");
  const colors = Object.entries(style?.colors ?? {});
  const outlines = Object.entries(style?.outlines ?? {});
  const glows = Object.entries(style?.glows ?? {});
  const options = {
    fill: colors.map(([key]) => key),
    stroke: colors.map(([key]) => key),
    outline: outlines.map(([key]) => key),
    glow: glows.map(([key]) => key),
  };
  const otherTokens = [
    ...outlines.map(([key, value]) => ({ kind: "outlines" as const, key, text: `${value.width}px ${value.color}` })),
    ...glows.map(([key, value]) => ({ kind: "glows" as const, key, text: `${value.blur}px ${value.color}` })),
  ];
  const count = (kind: keyof StyleUsage, key: string) => usage[kind][key]?.length ?? 0;
  // Only offer kinds that have tokens (or that the node is already bound to).
  const bindings = node ? bindable(node).filter((key) => options[key].length || node.use?.[key]) : [];
  return (
    <section className="prop-section" data-testid="style-section">
      <h3>{COPY.style}</h3>
      <div className="prop-stack">
        {colors.length + otherTokens.length === 0 ? <p className="hint">{COPY.styleEmpty}</p> : null}
        {colors.map(([key, value]) => (
          <div className="style-token color-field" key={key} data-testid={`style-token-${key}`}>
            <ColorInput
              aria-label={COPY.styleColorOf(key)}
              data-testid={`style-color-${key}`}
              value={swatchHex(value)}
              onCommit={color => onStyleChange({ colors: { [key]: withAlphaOf(value, color) } })}
            />
            <span className="style-token-name">{key}</span>
            <span className="style-token-value">{value}</span>
            <span className="style-token-count" title={COPY.styleUsedBy} data-testid={`style-count-${key}`}>
              {count("colors", key)}
            </span>
          </div>
        ))}
        {otherTokens.map(({ kind, key, text }) => (
          <div className="style-token" key={`${kind}-${key}`} data-testid={`style-token-${key}`}>
            <span className="style-token-name">{key}</span>
            <span className="style-token-value">{text}</span>
            <span className="style-token-count" title={COPY.styleUsedBy}>
              {count(kind, key)}
            </span>
          </div>
        ))}
        <form
          className="style-add"
          onSubmit={(event) => {
            event.preventDefault();
            if (!name.trim()) return;
            onStyleChange({ colors: { [name.trim()]: color } });
            setName("");
          }}
        >
          <span className="color-field">
            <input type="color" aria-label={COPY.color} data-testid="style-new-color" value={color} onChange={(event) => setColor(event.target.value)} />
            <input
              aria-label={COPY.styleTokenName}
              placeholder={COPY.styleTokenName}
              data-testid="style-new-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </span>
          <button type="submit" className="text-btn" data-testid="style-add">
            {COPY.styleAdd}
          </button>
        </form>
        {node && bindings.length ? (
          <div className="prop-stack" data-testid="style-apply">
            <p className="hint">{COPY.styleApply}</p>
            {bindings.map((key) => (
              <div className="field labeled wide" key={key}>
                <label htmlFor={`style-use-${key}`}>{BIND_LABEL[key]}</label>
                <select
                  id={`style-use-${key}`}
                  data-testid={`style-use-${key}`}
                  value={node.use?.[key] ?? ""}
                  onChange={(event) => onBind({ [key]: event.target.value || null })}
                >
                  <option value="">{COPY.none}</option>
                  {options[key].map((option) => (
                    <option key={option} value={option}>
                      {option}
                    </option>
                  ))}
                </select>
              </div>
            ))}
          </div>
        ) : null}
      </div>
    </section>
  );
}
