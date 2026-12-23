import { useEffect, useState } from "react";
import type { DesignWarning } from "../core/types";
import { fetchFrameWarnings } from "./api";

const WARNINGS_DEBOUNCE_MS = 400;

/**
 * Warnings for one frame, read from the saved file. Refetches (debounced) when `version` changes
 * while nothing is unsaved, so edits are checked after autosave. Superseded checks are cancelled and
 * a failed request shows no warnings.
 */
export function useFrameWarnings(
  filePath: string | null,
  frameId: string | null,
  version: unknown,
  dirty: boolean,
): DesignWarning[] {
  const key = filePath && frameId ? `${filePath}\n${frameId}` : "";
  const [state, setState] = useState<{ key: string; warnings: DesignWarning[] }>({ key: "", warnings: [] });

  useEffect(() => {
    if (!filePath || !frameId || dirty) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void fetchFrameWarnings({ path: filePath, frameId }, controller.signal)
        .catch((): DesignWarning[] => [])
        .then((warnings) => {
          if (!controller.signal.aborted) setState({ key, warnings });
        });
    }, WARNINGS_DEBOUNCE_MS);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [filePath, frameId, version, dirty, key]);

  return state.key === key ? state.warnings : [];
}
