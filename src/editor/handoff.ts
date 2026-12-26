import { HANDOFF_TTL, handoffSchema, type Handoff } from "../core/handoff";
import type { OpenedDocument } from "./api";
import { COPY } from "./copy";

declare global {
  interface Window {
    desktop?: {
      listen: (open: (file: OpenedDocument) => void, close: () => void) => () => void;
      close: () => Promise<void>;
      detach: (data: Handoff) => Promise<boolean>;
      take: (id: string) => Promise<unknown>;
      acknowledge: (id: string) => Promise<void>;
    };
  }
}

const prefix = "local-design:handoff:";

export function clearExpired(storage: Pick<Storage, "length" | "key" | "getItem" | "removeItem">, now: number) {
  for (let i = storage.length - 1; i >= 0; i--) {
    const key = storage.key(i);
    if (!key?.startsWith(prefix)) continue;
    try {
      if (JSON.parse(storage.getItem(key)!).expires > now) continue;
    } catch { /* discard incomplete entries */ }
    storage.removeItem(key);
  }
}

export async function receiveHandoff(id: string): Promise<Handoff> {
  if (window.desktop) return handoffSchema.parse(await window.desktop.take(id));
  const key = prefix + id;
  const entry = JSON.parse(localStorage.getItem(key) ?? "null");
  localStorage.removeItem(key);
  if (!window.opener || !entry || entry.expires <= Date.now()) throw new Error(COPY.detachFailed);
  return handoffSchema.parse(entry.data);
}

export function acknowledge(id: string) {
  if (window.desktop) return window.desktop.acknowledge(id);
  window.opener.postMessage({ handoff: id }, location.origin);
}

export async function sendHandoff(data: Handoff): Promise<string | null> {
  if (window.desktop) return await window.desktop.detach(data) ? null : COPY.detachFailed;
  const id = crypto.randomUUID();
  const key = prefix + id;
  const url = new URL("/", location.origin);
  if (data.filePath) url.searchParams.set("file", data.filePath);
  url.searchParams.set("handoff", id);
  const lang = new URLSearchParams(location.search).get("lang");
  if (lang) url.searchParams.set("lang", lang);
  clearExpired(localStorage, Date.now());
  localStorage.setItem(key, JSON.stringify({ expires: Date.now() + HANDOFF_TTL, data }));
  try {
    const child = window.open(url.href, "_blank", "popup,width=1280,height=800");
    if (!child) return COPY.popupBlocked;
    return await new Promise<string | null>(resolve => {
      const finish = (message: string | null) => {
        clearInterval(timer);
        window.removeEventListener("message", received);
        resolve(message);
      };
      const received = (event: MessageEvent) => {
        if (event.origin === location.origin && event.source === child && event.data?.handoff === id) finish(null);
      };
      const deadline = Date.now() + HANDOFF_TTL;
      const timer = setInterval(() => {
        if (child.closed || Date.now() >= deadline) finish(COPY.detachFailed);
      }, 250);
      window.addEventListener("message", received);
    });
  } finally {
    localStorage.removeItem(key);
  }
}
