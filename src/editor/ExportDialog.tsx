import { COPY } from "./copy";

interface Props {
  defaultOut: string;
  hasSelection: boolean;
  onClose: () => void;
  onExport: (opts: {
    kind: "png" | "svg";
    target: "frame" | "selection";
    scale: number;
    transparent: boolean;
    outPath: string;
  }) => Promise<void>;
}

export function ExportDialog({ defaultOut, hasSelection, onClose, onExport }: Props) {
  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    await onExport({
      kind: data.get("kind") === "svg" ? "svg" : "png",
      target: data.get("target") === "selection" ? "selection" : "frame",
      scale: Number(data.get("scale") ?? 1),
      transparent: data.get("transparent") === "on",
      outPath: String(data.get("outPath") ?? ""),
    });
  };

  return (
    <div className="modal-backdrop" data-testid="export-dialog">
      <form className="modal" onSubmit={submit}>
        <h2>{COPY.exportTitle}</h2>
        <label>
          {COPY.format}
          <select name="kind" defaultValue="png" data-testid="export-kind">
            <option value="png">PNG</option>
            <option value="svg">SVG</option>
          </select>
        </label>
        <label>
          {COPY.target}
          <select name="target" defaultValue="frame" data-testid="export-target">
            <option value="frame">{COPY.frame}</option>
            <option value="selection" disabled={!hasSelection}>
              {COPY.selection}
            </option>
          </select>
        </label>
        <label>
          {COPY.scale}
          <select name="scale" defaultValue="1" data-testid="export-scale">
            <option value="1">1x</option>
            <option value="2">2x</option>
            <option value="3">3x</option>
          </select>
        </label>
        <label className="check-row">
          <input type="checkbox" name="transparent" data-testid="export-transparent" />
          {COPY.transparent}
        </label>
        <label>
          {COPY.outputPath}
          <input name="outPath" data-testid="export-path" data-doc-content defaultValue={defaultOut} required />
        </label>
        <div className="modal-actions">
          <button type="button" onClick={onClose}>
            {COPY.cancel}
          </button>
          <button type="submit" className="primary" data-testid="export-confirm">
            {COPY.export}
          </button>
        </div>
      </form>
    </div>
  );
}
