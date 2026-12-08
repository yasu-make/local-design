import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Inter 4.1 static faces (SIL OFL 1.1, fonts/OFL.txt) shipped in the repo's fonts/ folder, so the
 * default text and generic sans-serif look the same on every OS. Static faces because resvg does
 * not pick weights from a variable font. Weights between them match by CSS rules (600 → 700).
 */
const FONT_DIR = fileURLToPath(new URL("../../fonts/", import.meta.url));
export const BUNDLED_FONT_FILES = ["Inter-Regular.ttf", "Inter-Bold.ttf", "Inter-ExtraBold.ttf"].map((file) =>
  path.join(FONT_DIR, file),
);

/** Code points with a glyph in a TrueType/OpenType font, from its format 12 cmap (Inter has one). */
function fontCodePoints(font: Buffer): Set<number> {
  const numTables = font.readUInt16BE(4);
  let cmap = -1;
  for (let i = 0; i < numTables; i += 1) {
    const record = 12 + i * 16;
    if (font.toString("latin1", record, record + 4) === "cmap") cmap = font.readUInt32BE(record + 8);
  }
  if (cmap < 0) throw new Error("Font has no cmap table");
  for (let i = 0; i < font.readUInt16BE(cmap + 2); i += 1) {
    const table = cmap + font.readUInt32BE(cmap + 4 + i * 8 + 4);
    if (font.readUInt16BE(table) !== 12) continue;
    const out = new Set<number>();
    for (let g = 0; g < font.readUInt32BE(table + 12); g += 1) {
      const group = table + 16 + g * 12;
      const start = font.readUInt32BE(group);
      const glyph = font.readUInt32BE(group + 8);
      for (let c = start; c <= font.readUInt32BE(group + 4); c += 1) {
        if (glyph + c - start !== 0) out.add(c);
      }
    }
    return out;
  }
  throw new Error("Font has no format 12 cmap");
}

let bundledCodePoints: Set<number> | undefined;

/** Code points every bundled Inter face can draw. */
function bundledCoverage(): Set<number> {
  if (!bundledCodePoints) {
    const [first, ...rest] = BUNDLED_FONT_FILES.map((file) => fontCodePoints(readFileSync(file)));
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
    sansSerifFamily: "Inter",
  };
}
