import { useEffect, useState } from "react";
import type { DesignWarning } from "../core/types";
import { fetchFrameWarnings } from "./api";

const WARNINGS_DEBOUNCE_MS = 400;

/**
 * Warnings for one frame, read from the saved file. Refetches (debounced) when `version` changes
 * while nothing is unsaved, so edits are checked after autosave. Older responses are dropped and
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
    const requestKey = `${filePath}\n${frameId}`;
    let stale = false;
    const timer = window.setTimeout(() => {
      void fetchFrameWarnings({ path: filePath, frameId })
        .catch((): DesignWarning[] => [])
        .then((warnings) => {
          if (!stale) setState({ key: requestKey, warnings });
        });
    }, WARNINGS_DEBOUNCE_MS);
    return () => {
      stale = true;
      window.clearTimeout(timer);
    };
  }, [filePath, frameId, version, dirty]);

  return state.key === key ? state.warnings : [];
}
