import { faceCodePoints, fontCatalog, matchFace, type FontFaceInfo } from "./font-catalog.js";
import { BUNDLED_FONT_FILES, bundledCoverage, GENERIC_FAMILIES } from "./fonts.js";
import { collectTextNodes, textLines } from "./text-layout.js";
import type { DesignWarning, Frame, TextNode } from "./types.js";

/**
 * Which font draws each character of a text node in export, decided before resvg draws it.
 *
 * resvg 2.6 shapes a run of text with one font. When that font lacks any character, resvg looks
 * for a fallback font that has it, and if the fallback has every character of the run, it redraws
 * the whole run in the fallback (Menlo + "忘年会" came out all in Arial Unicode MS). So characters
 * the font lacks go into runs of their own, each drawn as a separate chunk with a fallback font
 * picked here. Inter-only text never reads system fonts.
 */

/**
 * 仮: fallback families tried, in order, for characters the node's fonts lack (after the other
 * families in its fontFamily list). Inter first (the default), then Japanese, Korean, and Chinese
 * fonts per OS, then wide-coverage fonts. Families that are not installed are skipped.
 */
const FALLBACK_FAMILIES = [
  "Inter",
  "Hiragino Sans",
  "Yu Gothic",
  "Meiryo",
  "Noto Sans CJK JP",
  "Noto Sans JP",
  "Apple SD Gothic Neo",
  "PingFang SC",
  "Apple Symbols",
  "Arial Unicode MS",
];

/** Family names in a CSS font-family list, quotes removed, generics mapped to resvg's defaults. */
export function fontFamilyList(fontFamily: string): string[] {
  return fontFamily
    .split(",")
    .map((name) => name.trim().replace(/^(['"])(.*)\1$/, "$2").trim())
    .filter(Boolean)
    .map((name) => GENERIC_FAMILIES[name.toLowerCase()] ?? name);
}

/** True when bundled Inter draws the whole node, so system fonts need not be read. */
export function bundledFontDrawsNode(node: TextNode): boolean {
  if (!fontFamilyList(node.fontFamily).every((family) => family.toLowerCase() === "inter")) return false;
  const coverage = bundledCoverage();
  for (const char of node.content) {
    const code = char.codePointAt(0)!;
    if (code !== 0x0a && code !== 0x0d && code !== 0x09 && !coverage.has(code)) return false;
  }
  return true;
}

export interface TextFontPlan {
  /** Runs per line (no x yet), set only when lines must be drawn as these runs instead of as written. */
  lines?: Array<Array<{ text: string; fontFamily: string }>>;
  /** Faces the plan uses, for the metrics key: re-measure when fonts are installed or removed. */
  signature: string;
  warnings: DesignWarning[];
}

const WHITESPACE = /^\s$/u;

interface Candidate {
  family: string;
  face: FontFaceInfo;
}

/** Faces resvg loads for this export: bundled, document, then system fonts. */
export function exportFaces(fontFiles: string[]): FontFaceInfo[] {
  return fontCatalog([...BUNDLED_FONT_FILES, ...fontFiles]);
}

/** The fonts for a node that bundledFontDrawsNode rejected, for its `lines` (default: as written). */
export function planTextFonts(node: TextNode, faces: FontFaceInfo[], lines = textLines(node.content)): TextFontPlan {
  const resolve = (family: string): Candidate | null => {
    const face = matchFace(faces, family, node.fontWeight);
    return face && face.outlines ? { family, face } : null;
  };
  const requested = fontFamilyList(node.fontFamily);
  const warnings: DesignWarning[] = [];
  let primary = requested.map(resolve).find((candidate) => candidate !== null) ?? null;
  const missing = !primary;
  if (!primary) {
    warnings.push({
      code: "font_missing",
      id: node.id,
      fontFamily: node.fontFamily,
      message: `Font "${node.fontFamily}" not found; drawn in Inter. Install it, or put its .ttf/.otf next to the file or in its fonts/ folder.`,
    });
    primary = resolve("Inter")!;
  } else if (primary.face.variable && primary.face.weight !== node.fontWeight) {
    const weight = primary.face.weight;
    warnings.push({
      code: "font_variable",
      id: node.id,
      fontFamily: primary.family,
      weight,
      message: `"${primary.family}" is a variable font; export draws only weight ${weight}. For ${node.fontWeight}, use static .ttf/.otf files of it.`,
    });
  }
  const faceId = (candidate: Candidate) => `${candidate.face.file}#${candidate.face.index}`;
  // Text on a path is one chunk in resvg and cannot be split.
  if (node.textPath) return { signature: faceId(primary), warnings };
  const fallbacks: Candidate[] = [];
  for (const family of [...requested.slice(1), ...FALLBACK_FAMILIES]) {
    const candidate = resolve(family);
    if (candidate && candidate.face !== primary.face && !fallbacks.some((seen) => seen.face === candidate.face)) {
      fallbacks.push(candidate);
    }
  }
  const has = (candidate: Candidate, code: number) => faceCodePoints(candidate.face).has(code);
  const used = new Set<Candidate>([primary]);
  let split = missing;
  const planned = lines.map((line) => {
    const runs: Array<{ text: string; fontFamily: string; candidate: Candidate | null }> = [];
    for (const char of line) {
      const code = char.codePointAt(0)!;
      const current = runs.at(-1);
      let candidate: Candidate | null;
      if (has(primary, code)) candidate = primary;
      else if (WHITESPACE.test(char) && current?.candidate && has(current.candidate, code)) candidate = current.candidate;
      else candidate = fallbacks.find((fallback) => has(fallback, code)) ?? null;
      // No font has it: its own run in the node's font, so resvg's fallback cannot spread past it.
      if (candidate !== primary) split = true;
      if (candidate) used.add(candidate);
      if (current && current.candidate === candidate) current.text += char;
      else runs.push({ text: char, fontFamily: candidate?.family ?? primary.family, candidate });
    }
    return runs.length ? runs.map(({ text, fontFamily }) => ({ text, fontFamily })) : [{ text: "", fontFamily: primary.family }];
  });
  return { lines: split ? planned : undefined, signature: [...used].map(faceId).join("|"), warnings };
}

/** font_missing and font_variable for every text node in the frame. */
export function fontWarnings(frame: Frame, fontFiles: string[] = []): DesignWarning[] {
  const nodes = collectTextNodes(frame.children).filter((node) => !bundledFontDrawsNode(node));
  if (nodes.length === 0) return [];
  const faces = exportFaces(fontFiles);
  return nodes.flatMap((node) => planTextFonts(node, faces).warnings);
}
