import { COPY } from "./copy";

export function ExportReplacePrompt({
  files,
  onCancel,
  onReplace,
}: {
  files: string[];
  onCancel: () => void;
  onReplace: () => void;
}) {
  return (
    <div className="export-replace" data-testid="export-replace">
      <p>{COPY.replaceFiles}</p>
      <ul>
        {files.map((file) => (
          <li key={file}>{file}</li>
        ))}
      </ul>
      <div className="modal-actions">
        <button type="button" onClick={onCancel}>
          {COPY.cancel}
        </button>
        <button type="button" className="primary" data-testid="export-replace-confirm" onClick={onReplace}>
          {COPY.replace}
        </button>
      </div>
    </div>
  );
}
