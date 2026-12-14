import { useEffect, useMemo, useState } from "react";
import { DEFAULTS } from "../constants";
import { exportCanvasBox } from "../core/export-bounds";
import { isExportTransparent } from "../core/export-flags";
import {
  DEFAULT_EXPORT_SIZE,
  DEFAULT_EXPORT_SIZES_TEXT,
  formatExportDimensions,
  parseExportSize,
  parseExportSizeList,
  resolveExportSize,
} from "../core/export-size";
import { EXPORT_PRESETS } from "../core/templates";
import type { DesignWarning, Frame } from "../core/types";
import {
  chooseExportFile,
  chooseExportFolder,
  exportAllViaApi,
  fetchExportDialogSupport,
  previewExport,
} from "./api";
import { COPY } from "./copy";
import { ExportReplacePrompt } from "./ExportReplacePrompt";
import { FrameWarnings } from "./FrameWarnings";
import { ReviewPreview } from "./ReviewPreview";
import { runSingleExport } from "./run-export";

interface Props {
  filePath: string;
  frame: Frame;
  frames: Frame[];
  selectedIds: string[];
  initialTarget?: "frame" | "selection";
  onClose: () => void;
  onExported: (outPath: string) => void;
  onError: (message: string) => void;
  warnings: DesignWarning[];
  /** Select the node a clicked warning points at (App also closes the dialog). */
  onSelectWarning: (id: string) => void;
}

type Target = "frame" | "selection" | "all";

export function ExportDialog({
  filePath,
  frame,
  frames,
  selectedIds,
  initialTarget,
  onClose,
  onExported,
  onError,
  warnings,
  onSelectWarning,
}: Props) {
  const [target, setTarget] = useState<Target>(
    initialTarget === "selection" && selectedIds.length > 0 ? "selection" : "frame",
  );
  const [kind, setKind] = useState<"png" | "svg">("png");
  const [size, setSize] = useState(DEFAULT_EXPORT_SIZE);
  const [sizesText, setSizesText] = useState(DEFAULT_EXPORT_SIZES_TEXT);
  const [fmtPng, setFmtPng] = useState(true);
  const [fmtSvg, setFmtSvg] = useState(false);
  const [transparent, setTransparent] = useState(() => isExportTransparent(frame));
  const [pattern, setPattern] = useState<string>(DEFAULTS.exportPattern);
  const [handle, setHandle] = useState<string | null>(null);
  const [displayPath, setDisplayPath] = useState<string | null>(null);
  const [support, setSupport] = useState<{ saveFile: boolean; folder: boolean } | null>(null);
  const [sizeError, setSizeError] = useState<string | null>(null);
  const [inlineError, setInlineError] = useState<string | null>(null);
  const [existingFiles, setExistingFiles] = useState<string[] | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewMeta, setPreviewMeta] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [choosing, setChoosing] = useState(false);

  const hasSelection = selectedIds.length > 0;
  const batch = target === "all";
  const dialogOk = support ? (batch ? support.folder : support.saveFile) : false;

  const source = useMemo(() => {
    try {
      if (target === "selection" && selectedIds.length > 0) return exportCanvasBox(frame, selectedIds);
    } catch {
      /* fall through to the frame */
    }
    return { width: frame.width, height: frame.height };
  }, [target, frame, selectedIds]);

  const dimensionLabels = useMemo(() => {
    try {
      const specs = batch
        ? parseExportSizeList(sizesText, [])
        : [parseExportSize(size)];
      if (batch) {
        return frames.slice(0, 4).flatMap((item) =>
          specs.map((spec) => {
            const resolved = resolveExportSize(spec, item.width, item.height);
            const prefix = frames.length > 1 ? `${item.name}: ` : "";
            return `${prefix}${formatExportDimensions(resolved)}`;
          }),
        );
      }
      return specs.map((spec) => formatExportDimensions(resolveExportSize(spec, source.width, source.height)));
    } catch {
      return [];
    }
  }, [batch, sizesText, size, frames, source]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    let cancelled = false;
    void fetchExportDialogSupport()
      .then((value) => {
        if (!cancelled) setSupport(value);
      })
      .catch((error: unknown) => {
        if (!cancelled) onError(error instanceof Error ? error.message : COPY.exportFailed);
      });
    return () => {
      cancelled = true;
    };
  }, [onError]);

  useEffect(() => {
    try {
      if (batch) parseExportSizeList(sizesText, []);
      else parseExportSize(size);
      setSizeError(null);
    } catch (error) {
      setSizeError(error instanceof Error ? error.message : COPY.exportFailed);
      return;
    }

    const firstSize = batch ? sizesText.split(",")[0]?.trim() || DEFAULT_EXPORT_SIZE : size;
    const previewFrame = batch ? frames[0] ?? frame : frame;
    let stale = false;
    const timer = window.setTimeout(() => {
      void previewExport({
        path: filePath,
        frameId: previewFrame.id,
        nodeIds: target === "selection" ? selectedIds : undefined,
        size: kind === "svg" && !batch ? DEFAULT_EXPORT_SIZE : firstSize,
        transparent,
      })
        .then((result) => {
          if (stale) return;
          setPreviewUrl((prev) => {
            if (prev) URL.revokeObjectURL(prev);
            return URL.createObjectURL(result.blob);
          });
          setPreviewMeta(`${result.width} x ${result.height} px · ${result.size}`);
          setInlineError(null);
        })
        .catch((error: unknown) => {
          if (stale) return;
          setInlineError(error instanceof Error ? error.message : COPY.exportFailed);
        });
    }, 200);
    return () => {
      stale = true;
      window.clearTimeout(timer);
    };
  }, [batch, sizesText, size, kind, transparent, filePath, frame, frames, target, selectedIds]);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const choose = async () => {
    setInlineError(null);
    setChoosing(true);
    try {
      const result = batch
        ? await chooseExportFolder({ path: filePath })
        : await chooseExportFile({
            path: filePath,
            defaultName: `${frame.name}.${kind}`,
          });
      if (result.status === "cancel") return;
      if (result.status === "unsupported") {
        setSupport({ saveFile: false, folder: false });
        return;
      }
      setHandle(result.handle);
      setDisplayPath(result.displayPath);
    } catch (error) {
      setInlineError(error instanceof Error ? error.message : COPY.exportFailed);
    } finally {
      setChoosing(false);
    }
  };

  const runExport = async (overwrite: boolean) => {
    if (!handle) return;
    setBusy(true);
    setInlineError(null);
    try {
      if (batch) {
        const formats: Array<"png" | "svg"> = [];
        if (fmtPng) formats.push("png");
        if (fmtSvg) formats.push("svg");
        const result = await exportAllViaApi({
          path: filePath,
          handle,
          formats: formats.length ? formats : ["png"],
          sizes: sizesText.split(",").map((part) => part.trim()).filter(Boolean),
          pattern,
          transparent,
          overwrite,
        });
        onExported(result.files[0]?.outPath ?? displayPath ?? "");
        return;
      }
      const result = await runSingleExport({
        path: filePath,
        kind,
        defaultName: `${frame.name}.${kind}`,
        frameId: frame.id,
        nodeIds: target === "selection" ? selectedIds : undefined,
        size: kind === "png" ? size : undefined,
        transparent,
        overwrite,
        handle,
        displayPath: displayPath ?? undefined,
      });
      if (result.status === "exported") {
        onExported(result.outPath);
        return;
      }
      if (result.status === "exists") {
        setExistingFiles(result.files);
        setHandle(result.handle);
        setDisplayPath(result.displayPath);
        return;
      }
    } catch (error) {
      setInlineError(error instanceof Error ? error.message : COPY.exportFailed);
    } finally {
      setBusy(false);
    }
  };

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (sizeError || !handle || !dialogOk) return;
    void runExport(false);
  };

  return (
    <div className="modal-backdrop" data-testid="export-dialog">
      <form className="modal export-modal" onSubmit={submit}>
        <h2>{COPY.exportTitle}</h2>
        <label>
          {COPY.target}
          <select
            name="target"
            value={target}
            data-testid="export-target"
            onChange={(event) => {
              const next = event.target.value === "selection" ? "selection" : event.target.value === "all" ? "all" : "frame";
              setTarget(next);
              setHandle(null);
              setDisplayPath(null);
              setExistingFiles(null);
            }}
          >
            <option value="frame">{COPY.frame}</option>
            <option value="selection" disabled={!hasSelection}>
              {COPY.selection}
            </option>
            <option value="all">{COPY.allFrames}</option>
          </select>
        </label>
        {batch ? (
          <fieldset className="export-all-opts">
            <legend>{COPY.allFrames}</legend>
            <label className="check-row">
              <input
                type="checkbox"
                checked={fmtPng}
                data-testid="export-fmt-png"
                onChange={(event) => setFmtPng(event.target.checked)}
              />
              PNG
            </label>
            <label className="check-row">
              <input
                type="checkbox"
                checked={fmtSvg}
                data-testid="export-fmt-svg"
                onChange={(event) => setFmtSvg(event.target.checked)}
              />
              SVG
            </label>
            <label>
              {COPY.sizes}
              <input
                value={sizesText}
                data-testid="export-sizes"
                onChange={(event) => setSizesText(event.target.value)}
              />
            </label>
            <label>
              {COPY.pattern}
              <input
                value={pattern}
                data-testid="export-pattern"
                onChange={(event) => setPattern(event.target.value)}
              />
            </label>
          </fieldset>
        ) : (
          <>
            <label>
              {COPY.format}
              <select
                name="kind"
                value={kind}
                data-testid="export-kind"
                onChange={(event) => {
                  setKind(event.target.value === "svg" ? "svg" : "png");
                  setHandle(null);
                  setDisplayPath(null);
                }}
              >
                <option value="png">PNG</option>
                <option value="svg">SVG</option>
              </select>
            </label>
            {kind === "png" ? (
              <label>
                {COPY.size}
                <input
                  value={size}
                  data-testid="export-size"
                  onChange={(event) => setSize(event.target.value)}
                />
              </label>
            ) : null}
          </>
        )}
        {batch || kind === "png" ? (
          <div className="export-presets">
            <span>{COPY.presets}</span>
            {EXPORT_PRESETS.filter((preset) => batch || preset.sizes.length === 1).map((preset) => (
              <button
                key={preset.id}
                type="button"
                data-testid={`export-preset-${preset.id}`}
                onClick={() => (batch ? setSizesText(preset.sizes.join(", ")) : setSize(preset.sizes[0]))}
              >
                {preset.label}
              </button>
            ))}
          </div>
        ) : null}
        {sizeError ? (
          <p className="export-inline-error" data-testid="export-size-error">
            {sizeError}
          </p>
        ) : null}
        <label className="check-row">
          <input
            type="checkbox"
            checked={transparent}
            data-testid="export-transparent"
            onChange={(event) => setTransparent(event.target.checked)}
          />
          {COPY.transparent}
        </label>
        <div className="export-preview-block">
          <span>{COPY.preview}</span>
          <div className="export-preview" data-testid="export-preview">
            {previewUrl ? <img src={previewUrl} alt="" data-testid="export-preview-image" /> : null}
          </div>
          <div className="export-dims" data-testid="export-dims">
            {(kind === "svg" && !batch
              ? [`${source.width} x ${source.height} px`]
              : dimensionLabels.length
                ? dimensionLabels
                : previewMeta
                  ? [previewMeta]
                  : []
            ).map((line) => (
              <div key={line}>{line}</div>
            ))}
          </div>
        </div>
        <ReviewPreview filePath={filePath} frame={frame} />
        <FrameWarnings frame={frame} expandLayout warnings={warnings} onSelect={onSelectWarning} testId="export-warnings" />
        <div className="export-footer">
          {support && !dialogOk ? (
            <p className="export-inline-error" data-testid="export-need-dialog">
              {COPY.needDialog}
            </p>
          ) : (
            <div className="export-location-row">
              <span>{COPY.location}</span>
              <div className="export-location" data-testid="export-location">
                {choosing ? COPY.choosingLocation : (displayPath ?? COPY.notChosen)}
              </div>
              <button
                type="button"
                data-testid="export-choose"
                onClick={() => void choose()}
                disabled={!support || choosing}
              >
                {batch ? COPY.chooseFolder : COPY.saveAs}
              </button>
            </div>
          )}
          {inlineError ? (
            <p className="export-inline-error" data-testid="export-inline-error">
              {inlineError}
            </p>
          ) : null}
          {existingFiles ? (
            <ExportReplacePrompt
              files={existingFiles}
              onCancel={() => setExistingFiles(null)}
              onReplace={() => {
                setExistingFiles(null);
                void runExport(true);
              }}
            />
          ) : null}
          <div className="modal-actions">
            <button type="button" onClick={onClose}>
              {COPY.cancel}
            </button>
            <button
              type="submit"
              className="primary"
              data-testid="export-confirm"
              disabled={!handle || Boolean(sizeError) || !dialogOk || busy}
            >
              {COPY.export}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
