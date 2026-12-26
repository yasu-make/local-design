import { StrictMode } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { BUNDLED_INTER_FACES } from "../constants";
import { Tabs } from "./Tabs";
import { clearExpired, receiveHandoff } from "./handoff";
import { validFilePath } from "../core/handoff";
import { COPY, japanese } from "./copy";
import "./styles.css";

document.documentElement.lang = japanese ? "ja" : "en";

// The Inter faces export draws with, served by the local server from fonts/ (not bundled again).
for (const face of BUNDLED_INTER_FACES) {
  document.fonts.add(new FontFace("Inter", `url(/fonts/${face.file})`, { weight: String(face.weight) }));
}

const root = document.getElementById("root");
if (!root) throw new Error("root element missing");

const renderer = createRoot(root);
async function start(container: HTMLElement) {
  const url = new URL(location.href);
  const receiving = url.hash === "#handoff";
  const parent = window.opener;
  window.opener = null;
  const files = url.searchParams.getAll("file");
  const invalid = files.length > 1 || (files.length === 1 && !validFilePath(files[0]));
  const unexpected = url.searchParams.has("handoff") || (receiving && files.length > 0);
  if (invalid || unexpected || receiving) {
    url.hash = "";
    url.searchParams.delete("handoff");
    url.searchParams.delete("file");
    history.replaceState(null, "", url);
  }
  try {
    if (!window.desktop) clearExpired(localStorage, Date.now());
    if (receiving && !unexpected) {
      const { data, acknowledge } = await receiveHandoff(parent);
      flushSync(() => renderer.render(<StrictMode><Tabs restored={data.filePath ? data : undefined}/></StrictMode>));
      if (!container.firstElementChild) throw new Error("Editor failed to mount");
      // Release the startup snapshot once each editor owns its history.
      renderer.render(<StrictMode><Tabs/></StrictMode>);
      await acknowledge();
      return;
    }
  } catch {
    if (receiving) parent?.postMessage("handoff-failed", location.origin);
  }
  const error = unexpected || receiving ? COPY.detachFailed : invalid ? COPY.cantOpen : undefined;
  renderer.render(<StrictMode><Tabs key="startup" initialError={error} file={error ? undefined : files[0]}/></StrictMode>);
}
void start(root);
