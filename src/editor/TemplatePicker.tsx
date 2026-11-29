import { useEffect } from "react";
import { DOCUMENT_TEMPLATES } from "../core/templates";
import { COPY } from "./copy";

interface Props {
  onChoose: (templateId: string) => void;
  onCancel: () => void;
}

export function TemplatePicker({ onChoose, onCancel }: Props) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onCancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);

  return (
    <div className="modal-backdrop" data-testid="template-picker">
      <div className="modal" role="dialog" aria-label={COPY.newTitle}>
        <h2>{COPY.newTitle}</h2>
        <div className="template-list">
          {DOCUMENT_TEMPLATES.map((template, index) => (
            <button
              key={template.id}
              type="button"
              className="template-option"
              data-testid={`template-${template.id}`}
              autoFocus={index === 0}
              onClick={() => onChoose(template.id)}
            >
              <span>{template.label}</span>
              <span className="template-meta">
                {template.width} x {template.height}
              </span>
            </button>
          ))}
        </div>
        <div className="modal-actions">
          <button type="button" data-testid="template-cancel" onClick={onCancel}>
            {COPY.cancel}
          </button>
        </div>
      </div>
    </div>
  );
}
