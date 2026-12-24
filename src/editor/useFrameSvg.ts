import { useLayoutEffect, useRef } from "react";
import { nodeTransformAttr } from "../core/document";
import { isDataUrl } from "../core/image-href";
import { frameInnerSvg } from "../core/svg";
import type { DesignNode, Frame } from "../core/types";
import { embeddedPreviewUrl } from "./imagePreview";

export function useFrameSvg(
  frame: Frame,
  documentPath: string | undefined,
  previews: ReadonlyMap<string, string>,
  movingNodes: ReadonlyMap<string, DesignNode> | null,
) {
  const svg = useRef<SVGSVGElement>(null);
  const markup = useRef<string | null>(null);
  const embedded = useRef(new Map<string, string>());
  const groups = useRef(new Map<string, SVGGElement>());
  const originals = useRef(new Map<SVGGElement, string>());

  // Allocate only for committed renders. Identical sources share one URL across edits.
  useLayoutEffect(() => {
    const urls = embedded.current;
    return () => {
      for (const url of urls.values()) if (url) URL.revokeObjectURL(url);
      urls.clear();
    };
  }, [documentPath]);

  useLayoutEffect(() => {
    const root = svg.current!;
    const urls = embedded.current;
    const used = new Set<string>();
    const next = frameInnerSvg(frame, {
      interactive: true, documentPath, imageHrefMode: "browser",
      previewHref(src) {
        if (!isDataUrl(src)) return previews.get(src);
        used.add(src);
        if (!urls.has(src)) urls.set(src, embeddedPreviewUrl(src));
        return urls.get(src);
      },
    });
    for (const [src, url] of urls) {
      if (used.has(src)) continue;
      if (url) URL.revokeObjectURL(url);
      urls.delete(src);
    }
    // Reopening the same content must not detach the target of an in-flight event.
    if (next === markup.current) return;
    root.innerHTML = next;
    markup.current = next;
    originals.current.clear();
    groups.current.clear();
    for (const group of root.querySelectorAll<SVGGElement>("g[data-node-id]")) {
      groups.current.set(group.dataset.nodeId!, group);
    }
  }, [frame, documentPath, previews]);

  useLayoutEffect(() => {
    const original = originals.current;
    for (const [group, transform] of original) {
      if (movingNodes?.has(group.dataset.nodeId!)) continue;
      group.setAttribute("transform", transform);
      original.delete(group);
    }
    if (!movingNodes) return;
    for (const [id, node] of movingNodes) {
      const group = groups.current.get(id);
      if (!group) continue;
      if (!original.has(group)) original.set(group, group.getAttribute("transform")!);
      group.setAttribute("transform", nodeTransformAttr(node));
    }
  }, [movingNodes, frame, documentPath, previews]);

  return svg;
}
