import { COPY } from "./copy";

interface Props {
  defaultOut: string;
  defaultOutDir: string;
  hasSelection: boolean;
  onClose: () => void;
  onExport: (opts: {
    kind: "png" | "svg";
    target: "frame" | "selection" | "all";
    scale: number;
    scales: number[];
    formats: Array<"png" | "svg">;
    transparent: boolean;
    outPath: string;
    outDir: string;
    pattern: string;
  }) => Promise<void>;
}

export function ExportDialog({ defaultOut, defaultOutDir, hasSelection, onClose, onExport }: Props) {
  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const target = (data.get("target") as string) || "frame";
    const scales = ["1", "2", "3"].filter((value) => data.get(`scale-${value}`) === "on").map(Number);
    const formats: Array<"png" | "svg"> = [];
    if (data.get("fmt-png") === "on") formats.push("png");
    if (data.get("fmt-svg") === "on") formats.push("svg");
    await onExport({
      kind: data.get("kind") === "svg" ? "svg" : "png",
      target: target === "selection" ? "selection" : target === "all" ? "all" : "frame",
      scale: Number(data.get("scale") ?? 1),
      scales: scales.length ? scales : [1],
      formats: formats.length ? formats : ["png"],
      transparent: data.get("transparent") === "on",
      outPath: String(data.get("outPath") ?? ""),
      outDir: String(data.get("outDir") ?? ""),
      pattern: String(data.get("pattern") ?? "{name}@{scale}x.{ext}"),
    });
  };

  return (
    <div className="modal-backdrop" data-testid="export-dialog">
      <form className="modal" onSubmit={submit}>
        <h2>{COPY.exportTitle}</h2>
        <label>
          {COPY.target}
          <select name="target" defaultValue="frame" data-testid="export-target">
            <option value="frame">{COPY.frame}</option>
            <option value="selection" disabled={!hasSelection}>
              {COPY.selection}
            </option>
            <option value="all">{COPY.allFrames}</option>
          </select>
        </label>
        <label>
          {COPY.format}
          <select name="kind" defaultValue="png" data-testid="export-kind">
            <option value="png">PNG</option>
            <option value="svg">SVG</option>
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
        <fieldset className="export-all-opts">
          <legend>{COPY.allFrames}</legend>
          <label className="check-row">
            <input type="checkbox" name="fmt-png" defaultChecked data-testid="export-fmt-png" />
            PNG
          </label>
          <label className="check-row">
            <input type="checkbox" name="fmt-svg" data-testid="export-fmt-svg" />
            SVG
          </label>
          <label className="check-row">
            <input type="checkbox" name="scale-1" defaultChecked data-testid="export-scale-1" />
            1x
          </label>
          <label className="check-row">
            <input type="checkbox" name="scale-2" defaultChecked data-testid="export-scale-2" />
            2x
          </label>
          <label className="check-row">
            <input type="checkbox" name="scale-3" data-testid="export-scale-3" />
            3x
          </label>
          <label>
            {COPY.outputFolder}
            <input name="outDir" data-testid="export-dir" data-doc-content defaultValue={defaultOutDir} />
          </label>
          <label>
            {COPY.pattern}
            <input name="pattern" data-testid="export-pattern" defaultValue="{name}@{scale}x.{ext}" />
          </label>
        </fieldset>
        <label className="check-row">
          <input type="checkbox" name="transparent" data-testid="export-transparent" />
          {COPY.transparent}
        </label>
        <label>
          {COPY.outputPath}
          <input name="outPath" data-testid="export-path" data-doc-content defaultValue={defaultOut} />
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
