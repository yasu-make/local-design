import { flattenNodes } from "../core/document";
import type { DesignWarning, Frame } from "../core/types";
import { COPY } from "./copy";
import "./frame-warnings.css";
import { warningTargetId, warningText } from "./warning-text";

interface Props {
  frame: Frame;
  warnings: DesignWarning[];
  onSelect: (id: string) => void;
  testId: string;
  expandLayout?: boolean;
}

export function FrameWarnings({ frame, warnings, onSelect, testId, expandLayout = false }: Props) {
  if (warnings.length === 0) return null;
  const names = new Map(flattenNodes(frame.children).map(node => [node.id, node.name]));
  const issues: DesignWarning[] = [];
  const layout: DesignWarning[] = [];
  for (const warning of warnings) {
    // Asymmetric layouts can be intentional. Keep these suggestions separate from export problems.
    (warning.code === "near_edge" || warning.code === "off_center" ? layout : issues).push(warning);
  }

  function group(items: DesignWarning[], title: string, expanded: boolean, kind: string) {
    if (!items.length) return null;
    return (
      <details key={frame.id + kind} className={kind} open={expanded}>
        <summary>{title} ({items.length})</summary>
        <ul>
          {items.map((warning) => {
            const id = warningTargetId(warning);
            const wholeFrame = warning.code === "near_edge" || (warning.code === "off_center" && !warning.id);
            return (
              <li key={warning.code + (wholeFrame ? "frame" : id)}>
                <button type="button" data-testid="warning-item" data-code={warning.code} onClick={() => onSelect(id)}>
                  <strong data-doc-content={!wholeFrame || undefined}>{wholeFrame ? COPY.warnings.content : names.get(id)}</strong>
                  {warningText(warning)}
                </button>
              </li>
            );
          })}
        </ul>
      </details>
    );
  }

  return (
    <section className="prop-section frame-warnings" data-testid={testId}>
      {group(issues, COPY.warnings.title, true, "issues")}
      {group(layout, COPY.warnings.layout, expandLayout, "layout-suggestions")}
    </section>
  );
}
