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
        <h2>書き出し</h2>
        <label>
          形式
          <select name="kind" defaultValue="png" data-testid="export-kind">
            <option value="png">PNG</option>
            <option value="svg">SVG</option>
          </select>
        </label>
        <label>
          対象
          <select name="target" defaultValue="frame" data-testid="export-target">
            <option value="frame">フレーム</option>
            <option value="selection" disabled={!hasSelection}>
              選択
            </option>
          </select>
        </label>
        <label>
          倍率
          <select name="scale" defaultValue="1" data-testid="export-scale">
            <option value="1">1x</option>
            <option value="2">2x</option>
            <option value="3">3x</option>
          </select>
        </label>
        <label>
          <input type="checkbox" name="transparent" data-testid="export-transparent" />
          背景を透明にする
        </label>
        <label>
          出力先
          <input name="outPath" data-testid="export-path" defaultValue={defaultOut} required />
        </label>
        <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
          <button type="button" onClick={onClose}>
            キャンセル
          </button>
          <button type="submit" data-testid="export-confirm">
            書き出す
          </button>
        </div>
      </form>
    </div>
  );
}
