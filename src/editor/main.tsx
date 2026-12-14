import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BUNDLED_INTER_FACES } from "../constants";
import { App } from "./App";
import { japanese } from "./copy";
import "./styles.css";

document.documentElement.lang = japanese ? "ja" : "en";

// The Inter faces export draws with, served by the local server from fonts/ (not bundled again).
for (const face of BUNDLED_INTER_FACES) {
  document.fonts.add(new FontFace("Inter", `url(/fonts/${face.file})`, { weight: String(face.weight) }));
}

const root = document.getElementById("root");
if (!root) throw new Error("root element missing");

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
