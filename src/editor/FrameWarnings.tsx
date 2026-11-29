import type { DesignWarning } from "../core/types";
import { COPY } from "./copy";
import "./frame-warnings.css";
import { warningTargetId, warningText } from "./warning-text";

interface Props {
  warnings: DesignWarning[];
  /** Called with the node to fix when a warning is clicked. */
  onSelect: (id: string) => void;
  testId: string;
}

/** Compact list of frame warnings; renders nothing when there are none. */
export function FrameWarnings({ warnings, onSelect, testId }: Props) {
  if (warnings.length === 0) return null;
  return (
    <section className="prop-section frame-warnings" data-testid={testId}>
      <h3>{COPY.warnings.title}</h3>
      <ul>
        {warnings.map((warning, index) => (
          <li key={`${warning.code}-${index}`}>
            <button
              type="button"
              data-testid="warning-item"
              data-code={warning.code}
              onClick={() => onSelect(warningTargetId(warning))}
            >
              {warningText(warning)}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
