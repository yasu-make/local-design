import path from "node:path";
import { fileURLToPath } from "node:url";
import { BUNDLED_INTER_FACES } from "../constants.js";
import { faceCodePoints, facesInFiles } from "./font-catalog.js";

/**
 * Inter 4.1 static faces (SIL OFL 1.1, fonts/OFL.txt) shipped in the repo's fonts/ folder, so the
 * default text and generic sans-serif look the same on every OS. Static faces because resvg does
 * not pick weights from a variable font. Weights between them match by CSS rules (600 → 700).
 */
export const BUNDLED_FONT_DIR = fileURLToPath(new URL("../../fonts/", import.meta.url));
export const BUNDLED_FONT_FILES = BUNDLED_INTER_FACES.map((face) => path.join(BUNDLED_FONT_DIR, face.file));

/** resvg's generic families: sans-serif is bundled Inter, the rest are its usual defaults. */
export const GENERIC_FAMILIES: Record<string, string> = {
  "sans-serif": "Inter",
  serif: "Times New Roman",
  monospace: "Courier New",
  cursive: "Comic Sans MS",
  fantasy: "Impact",
};

let bundledCodePoints: Set<number> | undefined;

/** Code points every bundled Inter face can draw. */
export function bundledCoverage(): Set<number> {
  if (!bundledCodePoints) {
    const [first, ...rest] = facesInFiles(BUNDLED_FONT_FILES).map(faceCodePoints);
    bundledCodePoints = new Set([...first].filter((c) => rest.every((set) => set.has(c))));
  }
  return bundledCodePoints;
}

const BUNDLED_FAMILIES = new Set(["inter", "sans-serif"]);
const XML_ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

function decodeXmlText(text: string): string | null {
  let unknown = false;
  const decoded = text.replace(/&(#x[0-9a-f]+|#\d+|\w+);?/gi, (_match, ref: string) => {
    if (ref[0] !== "#") {
      if (ref in XML_ENTITIES) return XML_ENTITIES[ref];
      unknown = true;
      return "";
    }
    const code = ref[1] === "x" || ref[1] === "X" ? parseInt(ref.slice(2), 16) : parseInt(ref.slice(1), 10);
    return String.fromCodePoint(code);
  });
  return unknown ? null : decoded;
}

/**
 * True when every <text> in `svg` is set in Inter (or sans-serif, which maps to it) and uses only
 * characters the bundled faces have, so system fonts would never be picked. CSS font rules and
 * unknown entities count as "no", which keeps system fonts loaded.
 */
export function bundledFontsSuffice(svg: string): boolean {
  if (/font(-family)?\s*:/i.test(svg)) return false;
  const coverage = bundledCoverage();
  for (const [, open, inner] of svg.matchAll(/<text\b([^>]*)>([\s\S]*?)<\/text>/g)) {
    const families = [...`${open}${inner}`.matchAll(/font-family="([^"]*)"/g)].map((match) => match[1]);
    if (families.length === 0) return false;
    for (const family of families) {
      const first = (decodeXmlText(family) ?? "").split(",")[0].trim().replace(/^['"]|['"]$/g, "").toLowerCase();
      if (!BUNDLED_FAMILIES.has(first)) return false;
    }
    const text = decodeXmlText(inner.replace(/<[^>]*>/g, ""));
    if (text === null) return false;
    for (const char of text) {
      const code = char.codePointAt(0)!;
      if (code !== 0x09 && code !== 0x0a && code !== 0x0d && !coverage.has(code)) return false;
    }
  }
  return true;
}

/**
 * resvg font options for `svg`: bundled Inter, then the document's own font files, then system
 * fonts. Scanning system fonts costs ~150ms, far more than drawing shapes, so they load only when
 * some text needs a family or character the bundled Inter lacks. An SVG without <text> loads no
 * fonts. (resvg does not draw text inside nested SVG images.)
 */
export function resvgFontOptions(svg: string, fontFiles: string[] = []) {
  if (!svg.includes("<text")) return { loadSystemFonts: false };
  return {
    loadSystemFonts: !bundledFontsSuffice(svg),
    fontFiles: [...BUNDLED_FONT_FILES, ...fontFiles],
    defaultFontFamily: "Inter",
    sansSerifFamily: GENERIC_FAMILIES["sans-serif"],
    serifFamily: GENERIC_FAMILIES.serif,
    monospaceFamily: GENERIC_FAMILIES.monospace,
    cursiveFamily: GENERIC_FAMILIES.cursive,
    fantasyFamily: GENERIC_FAMILIES.fantasy,
  };
}
