import { useEffect, useMemo, useRef, useState } from "react";
import { flattenNodes } from "../core/document";
import { isRemoteUrl } from "../core/image-href";
import { mimeForImageKind, sniffImageKind } from "../core/image-kind";
import type { Frame } from "../core/types";
import { COPY } from "./copy";

type Previews = ReadonlyMap<string, string>;
type Update = (change: (current: Previews) => Previews) => void;

function PreviewButton({ src, update }: { src: string; update: Update }) {
  const [state, setState] = useState<"idle" | "loading" | "failed" | "shown">("idle");
  const worker = useRef<Worker | null>(null);
  const blob = useRef<string | null>(null);

  useEffect(() => () => {
    worker.current?.terminate();
    worker.current = null;
    if (blob.current) {
      URL.revokeObjectURL(blob.current);
      blob.current = null;
      update(current => {
        const next = new Map(current);
        next.delete(src);
        return next;
      });
    }
  }, [src, update]);

  const url = URL.parse(src);
  if (!url || url.protocol !== "https:" || url.username || url.password) {
    return <li className="hint">{COPY.remoteUnsupported}</li>;
  }
  function load() {
    const task = new Worker("/image-preview-worker.js");
    worker.current = task;
    setState("loading");
    task.onerror = () => {
      task.terminate();
      setState("failed");
    };
    task.onmessage = async ({ data }: MessageEvent<Blob | null>) => {
      task.terminate();
      const kind = data && sniffImageKind(new Uint8Array(await data.slice(0, 1024).arrayBuffer()));
      if (worker.current !== task) return;
      if (!data || !kind) {
        setState("failed");
        return;
      }
      const href = URL.createObjectURL(data.slice(0, data.size, mimeForImageKind(kind)));
      blob.current = href;
      update(current => new Map(current).set(src, href));
      setState("shown");
    };
    task.postMessage(src);
  }

  return (
    <li>
      <button type="button" data-testid="remote-preview" title={url.href} disabled={state === "loading" || state === "shown"} onClick={load}>
        <strong data-doc-content>{url.origin}</strong>
        <span data-doc-content>{url.pathname}</span><br />
        {state === "shown" ? COPY.remoteShown : state === "loading" ? COPY.loading : COPY.remoteLoad}
      </button>
      {state === "failed" && <p role="alert" className="hint">{COPY.remoteFailed}</p>}
    </li>
  );
}

export function RemoteImages({ frame, update }: { frame: Frame; update: Update }) {
  const sources = useMemo(() => new Set(flattenNodes(frame.children).flatMap(node =>
    node.type === "image" && isRemoteUrl(node.src.trim()) ? [node.src.trim()] : [],
  )), [frame]);
  if (!sources.size) return null;
  return (
    <section className="prop-section frame-warnings">
      <details>
        <summary>{COPY.remoteImages} ({sources.size})</summary>
        <p className="hint">{COPY.remoteHint}</p>
        <ul>
          {Array.from(sources, src => <PreviewButton key={src} src={src} update={update} />)}
        </ul>
      </details>
    </section>
  );
}
