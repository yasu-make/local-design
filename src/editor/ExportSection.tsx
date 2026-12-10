import { ChevronDown, ChevronRight } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { exportCanvasBox } from "../core/export-bounds";
import {
  DEFAULT_EXPORT_SIZE,
  ExportSizeError,
  formatExportDimensions,
  parseExportSize,
  resolveExportSize,
} from "../core/export-size";
import type { Frame } from "../core/types";
import { fetchExportDialogSupport } from "./api";
import { COPY } from "./copy";
import { ExportReplacePrompt } from "./ExportReplacePrompt";
import { runSingleExport } from "./run-export";

interface Props {
  filePath: string;
  frame: Frame;
  selectedIds: string[];
  onExported: (outPath: string) => void;
  onError: (message: string) => void;
}

export function ExportSection(props: Props) {
  const [open, setOpen] = useState(false);
  return (
    <section className="export-section" data-testid="export-sidebar">
      <h3>
        <button
          type="button"
          className="export-toggle"
          data-testid="export-toggle"
          aria-expanded={open}
          aria-controls={open ? "export-sidebar-body" : undefined}
          onClick={() => setOpen((value) => !value)}
        >
          {open ? (
            <ChevronDown size={13} strokeWidth={1.75} aria-hidden />
          ) : (
            <ChevronRight size={13} strokeWidth={1.75} aria-hidden />
          )}
          {COPY.export}
        </button>
      </h3>
      {open ? <ExportBody {...props} /> : null}
    </section>
  );
}

function ExportBody({ filePath, frame, selectedIds, onExported, onError }: Props) {
  const [size, setSize] = useState(DEFAULT_EXPORT_SIZE);
  const [kind, setKind] = useState<"png" | "svg">("png");
  const [support, setSupport] = useState<{ saveFile: boolean; folder: boolean } | null>(null);
  const [sizeError, setSizeError] = useState<string | null>(null);
  const [existing, setExisting] = useState<{ files: string[]; handle: string; displayPath: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [choosing, setChoosing] = useState(false);

  const nodeIds = selectedIds.length > 0 ? selectedIds : undefined;
  const targetLabel = nodeIds
    ? selectedIds.length === 1
      ? (findName(frame, selectedIds[0]) ?? COPY.selection)
      : COPY.nSelected(selectedIds.length)
    : frame.name;

  const dims = useMemo(() => {
    try {
      const canvas = exportCanvasBox(frame, nodeIds);
      const spec = kind === "svg" ? DEFAULT_EXPORT_SIZE : parseExportSize(size);
      const resolved = resolveExportSize(spec, canvas.width, canvas.height);
      return formatExportDimensions(resolved);
    } catch {
      return null;
    }
  }, [frame, nodeIds, size, kind]);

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
    if (kind === "svg") {
      setSizeError(null);
      return;
    }
    try {
      parseExportSize(size);
      setSizeError(null);
    } catch (error) {
      setSizeError(error instanceof ExportSizeError ? error.message : COPY.exportFailed);
    }
  }, [size, kind]);

  const dialogOk = support?.saveFile === true;

  const run = async (overwrite: boolean, handle?: string, displayPath?: string) => {
    if (!dialogOk || sizeError) return;
    setBusy(true);
    // The native save dialog can open behind the browser, so say what the app is waiting for.
    setChoosing(!handle);
    try {
      const result = await runSingleExport({
        path: filePath,
        kind,
        defaultName: `${targetLabel}.${kind}`,
        frameId: frame.id,
        nodeIds,
        size: kind === "png" ? size : undefined,
        overwrite,
        handle,
        displayPath,
        onChosen: () => setChoosing(false),
      });
      if (result.status === "exported") {
        setExisting(null);
        onExported(result.outPath);
        return;
      }
      if (result.status === "exists") {
        setExisting({ files: result.files, handle: result.handle, displayPath: result.displayPath });
        return;
      }
      if (result.status === "unsupported") {
        setSupport({ saveFile: false, folder: false });
        return;
      }
    } catch (error) {
      onError(error instanceof Error ? error.message : COPY.exportFailed);
    } finally {
      setBusy(false);
      setChoosing(false);
    }
  };

  return (
    <div id="export-sidebar-body" className="export-section-body">
      <div className="export-sidebar-target" data-testid="export-sidebar-target" data-doc-content>
        {targetLabel}
      </div>
      {kind === "png" ? (
        <label className="export-sidebar-field">
          {COPY.size}
          <input value={size} data-testid="export-sidebar-size" onChange={(event) => setSize(event.target.value)} />
        </label>
      ) : null}
      <label className="export-sidebar-field">
        {COPY.format}
        <select
          value={kind}
          data-testid="export-sidebar-kind"
          onChange={(event) => setKind(event.target.value === "svg" ? "svg" : "png")}
        >
          <option value="png">PNG</option>
          <option value="svg">SVG</option>
        </select>
      </label>
      {sizeError ? (
        <p className="export-inline-error" data-testid="export-sidebar-size-error">
          {sizeError}
        </p>
      ) : dims ? (
        <div className="export-sidebar-dims" data-testid="export-sidebar-dims">
          {dims}
        </div>
      ) : null}
      {support && !dialogOk ? (
        <p className="export-inline-error" data-testid="export-sidebar-need-dialog">
          {COPY.needDialog}
        </p>
      ) : null}
      {existing ? (
        <ExportReplacePrompt
          files={existing.files}
          onCancel={() => setExisting(null)}
          onReplace={() => void run(true, existing.handle, existing.displayPath)}
        />
      ) : null}
      {choosing ? (
        <p className="export-sidebar-status" data-testid="export-sidebar-status" aria-live="polite">
          {COPY.choosingLocation}
        </p>
      ) : null}
      <button
        type="button"
        className="primary export-sidebar-export"
        data-testid="export-sidebar-export"
        disabled={!dialogOk || Boolean(sizeError) || busy}
        onClick={() => void run(false)}
      >
        {COPY.export}
      </button>
    </div>
  );
}

function findName(frame: Frame, id: string): string | undefined {
  const walk = (nodes: Frame["children"]): string | undefined => {
    for (const node of nodes) {
      if (node.id === id) return node.name;
      if (node.type === "group") {
        const nested = walk(node.children);
        if (nested) return nested;
      }
    }
    return undefined;
  };
  return walk(frame.children);
}
