import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BUNDLED_INTER_FACES } from "../constants";
import { Tabs } from "./Tabs";
import { clearExpired, receiveHandoff } from "./handoff";
import { japanese } from "./copy";
import "./styles.css";

document.documentElement.lang = japanese ? "ja" : "en";

// The Inter faces export draws with, served by the local server from fonts/ (not bundled again).
for (const face of BUNDLED_INTER_FACES) {
  document.fonts.add(new FontFace("Inter", `url(/fonts/${face.file})`, { weight: String(face.weight) }));
}

const root = document.getElementById("root");
if (!root) throw new Error("root element missing");

const renderer = createRoot(root);
async function start() {
  const id = new URLSearchParams(location.search).get("handoff");
  try {
    if (!window.desktop) clearExpired(localStorage, Date.now());
    const restored = id ? await receiveHandoff(id) : undefined;
    renderer.render(<StrictMode><Tabs restored={restored?.filePath ? restored : undefined} handoffId={id ?? undefined}/></StrictMode>);
  } catch {
    renderer.render(<StrictMode><Tabs failed={!!id}/></StrictMode>);
  }
}
void start();
