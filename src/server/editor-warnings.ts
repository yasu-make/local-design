import { Worker } from "node:worker_threads";
import { once } from "node:events";
import { loadPreparedFrame } from "../core/frame-warnings.js";
import type { DesignWarning } from "../core/types.js";

const entry = new URL(import.meta.url.endsWith(".ts") ? "./warnings-dev.mjs" : "./warnings-worker.js", import.meta.url);

// Contrast checks rasterize the frame repeatedly. Keep the HTTP thread free to serve
// images and stop obsolete work when the editor switches frames or closes.
export async function editorWarnings(file: string, frameId: string | undefined, signal: AbortSignal) {
  const prepared = await loadPreparedFrame(file, frameId);
  signal.throwIfAborted();
  const worker = new Worker(entry, { workerData: prepared });
  try {
    const [warnings] = await once(worker, "message", { signal }) as [DesignWarning[]];
    return { frameId: prepared.frameId, warnings };
  } finally {
    await worker.terminate();
  }
}
