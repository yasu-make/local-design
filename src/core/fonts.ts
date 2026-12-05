import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Inter 4.1 static faces (SIL OFL 1.1, fonts/OFL.txt) shipped in the repo's fonts/ folder, so the
 * default text and generic sans-serif look the same on every OS. Static faces because resvg does
 * not pick weights from a variable font. Weights between them match by CSS rules (600 → 700).
 */
const FONT_DIR = fileURLToPath(new URL("../../fonts/", import.meta.url));
const BUNDLED_FONT_FILES = ["Inter-Regular.ttf", "Inter-Bold.ttf", "Inter-ExtraBold.ttf"].map((file) => path.join(FONT_DIR, file));

/**
 * resvg font options for `svg`: bundled Inter, then the document's own font files, then system
 * fonts. Scanning system fonts costs ~150ms, far more than drawing shapes, so an SVG without
 * <text> loads no fonts. (resvg does not draw text inside nested SVG images.)
 */
export function resvgFontOptions(svg: string, fontFiles: string[] = []) {
  if (!svg.includes("<text")) return { loadSystemFonts: false };
  return {
    loadSystemFonts: true,
    fontFiles: [...BUNDLED_FONT_FILES, ...fontFiles],
    defaultFontFamily: "Inter",
    sansSerifFamily: "Inter",
  };
}
