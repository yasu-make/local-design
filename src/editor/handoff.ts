import { z } from "zod";
import { HANDOFF_TTL, handoffId, parseHandoff, type Handoff } from "../core/handoff";
import type { OpenedDocument } from "./api";
import { COPY } from "./copy";

declare global {
  interface Window {
    desktop?: {
      listen: (open: (file: OpenedDocument) => void, close: () => void) => () => void;
      close: () => Promise<void>;
      detach: (json: string) => Promise<boolean>;
      take: () => Promise<{ id: string; json: string }>;
      acknowledge: (id: string) => Promise<void>;
    };
  }
}

const prefix = "local-design:handoff:";
const storageLimit = 5 * 1024 * 1024;
const entrySchema = z.strictObject({
  expires: z.number().int(),
  ciphertext: z.string().min(24).max(storageLimit),
});

function readEntry(raw: string | null, now: number) {
  if (!raw || raw.length > storageLimit) throw new Error("Invalid handoff");
  const entry = entrySchema.parse(JSON.parse(raw));
  if (entry.expires <= now || entry.expires > now + HANDOFF_TTL) throw new Error("Expired handoff");
  return entry;
}

export function clearExpired(storage: Pick<Storage, "length" | "key" | "getItem" | "removeItem">, now: number) {
  for (let i = storage.length - 1; i >= 0; i--) {
    const key = storage.key(i);
    if (!key?.startsWith(prefix)) continue;
    try {
      readEntry(storage.getItem(key), now);
    } catch {
      storage.removeItem(key);
    }
  }
}

// Only the paired window receives the non-extractable key. Storage events expose ciphertext.
async function seal(json: string) {
  const bytes = new TextEncoder().encode(json);
  if (bytes.length * 4 / 3 > storageLimit) throw new Error("Handoff too large");
  const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, bytes));
  let binary = "";
  for (let i = 0; i < ciphertext.length; i += 32768) binary += String.fromCharCode(...ciphertext.subarray(i, i + 32768));
  return { key, iv, ciphertext: btoa(binary) };
}

function waitForKey(parent: Window) {
  return new Promise<MessageEvent>((resolve, reject) => {
    const timer = setTimeout(() => {
      window.removeEventListener("message", receive);
      reject(new Error("Expired handoff"));
    }, HANDOFF_TTL);
    function receive(event: MessageEvent) {
      if (event.source !== parent || event.origin !== location.origin || event.data?.type !== "handoff") return;
      window.removeEventListener("message", receive);
      clearTimeout(timer);
      resolve(event);
    }
    window.addEventListener("message", receive);
    parent.postMessage("handoff-ready", location.origin);
  });
}

export async function receiveHandoff(parent: Window | null) {
  const desktop = window.desktop;
  if (desktop) {
    const { id, json } = await desktop.take();
    handoffId.parse(id);
    return { data: parseHandoff(json), acknowledge: () => desktop.acknowledge(id) };
  }
  if (!parent || parent.closed || parent.location.origin !== location.origin) throw new Error("Invalid opener");
  const event = await waitForKey(parent);
  const { key, iv, expires } = event.data;
  const id = handoffId.parse(event.data.id);
  const storageKey = prefix + id;
  const raw = localStorage.getItem(storageKey);
  localStorage.removeItem(storageKey);
  const entry = readEntry(raw, Date.now());
  if (expires !== entry.expires || !(key instanceof CryptoKey) || !(iv instanceof Uint8Array) || iv.length !== 12) {
    throw new Error("Invalid handoff");
  }
  const bytes = Uint8Array.from(atob(entry.ciphertext), c => c.charCodeAt(0));
  const json = await crypto.subtle.decrypt({ name: "AES-GCM", iv: new Uint8Array(iv) }, key, bytes);
  const data = parseHandoff(new TextDecoder().decode(json));
  if (Date.now() >= expires) throw new Error("Expired handoff");
  return { data, acknowledge: () => parent.postMessage({ received: id }, location.origin) };
}

export async function sendHandoff(data: Handoff): Promise<string | null> {
  const json = JSON.stringify(data);
  if (window.desktop) return await window.desktop.detach(json) ? null : COPY.detachFailed;
  clearExpired(localStorage, Date.now());
  const id = crypto.randomUUID();
  const storageKey = prefix + id;
  const url = new URL("/#handoff", location.origin);
  const lang = new URLSearchParams(location.search).get("lang");
  if (lang === "ja" || lang === "en") url.searchParams.set("lang", lang);
  const child = window.open(url.href, "_blank", "popup,width=1280,height=800");
  if (!child) return COPY.popupBlocked;
  const expires = Date.now() + HANDOFF_TTL;
  return new Promise(resolve => {
    let state: "waiting" | "sealing" | "sent" | "done" = "waiting";
    const finish = (message: string | null) => {
      if (state === "done") return;
      state = "done";
      clearInterval(timer);
      window.removeEventListener("message", received);
      window.removeEventListener("pagehide", cancel);
      if (message && !child.closed) child.close();
      resolve(message);
      localStorage.removeItem(storageKey);
    };
    const cancel = () => finish(COPY.detachFailed);
    const timer = setInterval(() => {
      if (child.closed || Date.now() >= expires) cancel();
    }, 250);
    const received = (event: MessageEvent) => {
      if (event.origin !== location.origin || event.source !== child) return;
      if (event.data === "handoff-failed" || Date.now() >= expires || child.closed) return cancel();
      if (state === "sent" && event.data?.received === id) return finish(null);
      if (state !== "waiting" || event.data !== "handoff-ready") return;
      state = "sealing";
      void seal(json).then(({ key, iv, ciphertext }) => {
        if (state !== "sealing" || Date.now() >= expires) return cancel();
        localStorage.setItem(storageKey, JSON.stringify({ expires, ciphertext }));
        state = "sent";
        child.postMessage({ type: "handoff", id, key, iv, expires }, location.origin);
      }).catch(cancel);
    };
    window.addEventListener("message", received);
    window.addEventListener("pagehide", cancel);
  });
}
