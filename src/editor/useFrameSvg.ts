import { useLayoutEffect, useRef } from "react";
import { nodeTransformAttr } from "../core/document";
import { isDataUrl } from "../core/image-href";
import { frameInnerSvg, nodePreviewSvg } from "../core/svg";
import type { DesignNode, Frame } from "../core/types";
import { embeddedPreviewUrl } from "./imagePreview";

export interface NodeDraft {
  node: DesignNode;
  redraw?: "size" | "content";
}

export function useFrameSvg(
  frame: Frame,
  documentPath: string | undefined,
  previews: ReadonlyMap<string, string>,
  draftNodes: ReadonlyMap<string, NodeDraft> | null,
  framePreview: Frame,
) {
  const svg = useRef<SVGSVGElement>(null);
  const markup = useRef<string | null>(null);
  const embedded = useRef(new Map<string, string>());
  const groups = useRef(new Map<string, SVGGElement>());
  const originals = useRef(new Map<SVGGElement, ReturnType<typeof saveGroup>>());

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
    for (const rect of svg.current!.querySelectorAll("[data-frame-bg], [data-frame-vignette]")) {
      rect.setAttribute("width", String(framePreview.width));
      rect.setAttribute("height", String(framePreview.height));
    }
  }, [framePreview.width, framePreview.height, frame, previews, documentPath]);

  useLayoutEffect(() => {
    const original = originals.current;
    for (const [group, saved] of original) {
      if (draftNodes?.has(group.dataset.nodeId!)) continue;
      saved.restore();
      original.delete(group);
    }
    if (!draftNodes) return;
    let index = 0;
    for (const [id, { node, redraw }] of draftNodes) {
      const group = groups.current.get(id);
      if (!group) continue;
      const imageSize = redraw === "size" && node.type === "image" && !node.effects?.length && !node.adjust;
      const content = redraw === "content" || (redraw === "size" && node.type !== "group");
      const mode = imageSize ? "image" : content ? "content" : "transform";
      const saved = original.get(group);
      if (saved?.mode !== mode) {
        saved?.restore();
        original.set(group, saveGroup(group, mode));
      }
      group.setAttribute("transform", nodeTransformAttr(node));
      group.setAttribute("opacity", String(node.opacity));
      if (mode === "image" && node.type === "image") {
        const rx = Math.min(node.cornerRadius ?? 0, node.width / 2, node.height / 2);
        for (const el of group.querySelectorAll("image, rect")) {
          el.setAttribute("width", String(node.width));
          el.setAttribute("height", String(node.height));
          if (el.localName === "rect") el.setAttribute("rx", String(rx));
        }
      } else if (mode === "content") {
        group.innerHTML = nodePreviewSvg(node, index++, {
          interactive: true, documentPath, imageHrefMode: "browser",
          previewHref: src => isDataUrl(src) ? embedded.current.get(src) ?? "" : previews.get(src),
        });
      }
    }
  }, [draftNodes, frame, documentPath, previews]);

  return svg;
}

function saveGroup(group: SVGGElement, mode: "image" | "content" | "transform") {
  const restore = [saveAttributes(group, ["transform", "opacity"])];
  if (mode === "image") {
    for (const el of group.querySelectorAll("image, rect")) restore.push(saveAttributes(el, ["width", "height", "rx"]));
  }
  if (mode === "content") {
    const children = document.createDocumentFragment();
    while (group.firstChild) children.append(group.firstChild);
    restore.push(() => group.replaceChildren(children));
  }
  return { mode, restore: () => restore.forEach(reset => reset()) };
}

function saveAttributes(element: Element, keys: string[]) {
  const values = keys.map(key => element.getAttribute(key));
  return () => keys.forEach((key, i) => {
    const value = values[i];
    if (value === null) element.removeAttribute(key);
    else element.setAttribute(key, value);
  });
}
