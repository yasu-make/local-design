import { closeSync, fstatSync, openSync, readdirSync, readSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * The font faces resvg can use, read the way resvg's font database (fontdb 0.14) reads them:
 * the same folders, the same family names, the same weight matching. Node only.
 *
 * resvg gives no list of its fonts, so this lets export check a fontFamily before drawing,
 * pick a fallback face per character, and warn about fonts resvg cannot use as asked.
 */

export interface FontFaceInfo {
  file: string;
  /** Face index inside a .ttc/.otc collection (0 for a single font). */
  index: number;
  /** Family names resvg matches against (typographic family when the font has one). */
  families: string[];
  weight: number;
  italic: boolean;
  /** usWidthClass, 1–9 (5 = normal). */
  stretch: number;
  /** Has an fvar table. resvg draws only the default instance. */
  variable: boolean;
  /** Has glyf, CFF, or CFF2 outlines. Bitmap-only faces (color emoji) draw nothing in resvg. */
  outlines: boolean;
}

const MAX_CODE_POINT = 0x10ffff;
const FONT_EXTENSIONS = new Set(["ttf", "ttc", "TTF", "TTC", "otf", "otc", "OTF", "OTC"]);

/** Bytes at offset, never more than the file holds (a broken or hostile font cannot claim more). */
function readAt(fd: number, offset: number, length: number): Buffer {
  const buffer = Buffer.alloc(Math.max(0, Math.min(length, fstatSync(fd).size - offset)));
  return buffer.subarray(0, readSync(fd, buffer, 0, buffer.length, offset));
}

interface TableRecord {
  offset: number;
  length: number;
}

function tableDirectory(fd: number, faceOffset: number): Map<string, TableRecord> {
  const head = readAt(fd, faceOffset, 12);
  const count = head.readUInt16BE(4);
  const records = readAt(fd, faceOffset + 12, count * 16);
  const tables = new Map<string, TableRecord>();
  for (let i = 0; i < count; i += 1) {
    const at = i * 16;
    tables.set(records.toString("latin1", at, at + 4), {
      offset: records.readUInt32BE(at + 8),
      length: records.readUInt32BE(at + 12),
    });
  }
  return tables;
}

function faceOffsets(fd: number): number[] {
  const head = readAt(fd, 0, 12);
  if (head.length < 12) return [];
  if (head.toString("latin1", 0, 4) !== "ttcf") return [0];
  const count = head.readUInt32BE(8);
  const offsets = readAt(fd, 12, count * 4);
  return Array.from({ length: count }, (_, i) => offsets.readUInt32BE(i * 4));
}

/** Mac Roman bytes 0x80–0xFF. */
const MAC_ROMAN_HIGH =
  "ÄÅÇÉÑÖÜáàâäãåçéèêëíìîïñóòôöõúùûü†°¢£§•¶ß®©™´¨≠ÆØ∞±≤≥¥µ∂∑∏π∫ªºΩæø¿¡¬√ƒ≈∆«»… ÀÃÕŒœ–—“”‘’÷◊ÿŸ⁄€‹›ﬁﬂ‡·‚„‰ÂÊÁËÈÍÎÏÌÓÔÒÚÛÙıˆ˜¯˘˙˚¸˝˛ˇ";

function macRoman(bytes: Buffer): string {
  let out = "";
  for (const byte of bytes) out += byte < 0x80 ? String.fromCharCode(byte) : MAC_ROMAN_HIGH[byte - 0x80];
  return out;
}

function utf16be(bytes: Buffer): string {
  const copy = Buffer.from(bytes);
  if (copy.length % 2) return "";
  return copy.swap16().toString("utf16le");
}

/**
 * Family names as fontdb 0.14 collects them: Unicode names (platform 0, or Windows with encoding
 * 0/1) for the typographic family (ID 16), else the family (ID 1); plus the first Mac Roman name
 * when no English (US) Unicode name exists.
 */
function familyNames(name: Buffer): string[] {
  const count = name.readUInt16BE(2);
  const strings = name.readUInt16BE(4);
  const records = Array.from({ length: count }, (_, i) => {
    const at = 6 + i * 12;
    const [platform, encoding, language, id, length, offset] = [0, 2, 4, 6, 8, 10].map((k) => name.readUInt16BE(at + k));
    return { platform, encoding, language, id, bytes: name.subarray(strings + offset, strings + offset + length) };
  });
  const collect = (id: number) => {
    const found: Array<{ family: string; english: boolean }> = [];
    for (const record of records) {
      const unicode = record.platform === 0 || (record.platform === 3 && (record.encoding === 0 || record.encoding === 1));
      if (record.id === id && unicode) found.push({ family: utf16be(record.bytes), english: record.platform === 3 && record.language === 0x409 });
    }
    if (!found.some((entry) => entry.english)) {
      const mac = records.find((record) => record.id === id && record.platform === 1 && record.encoding === 0);
      if (mac) found.push({ family: macRoman(mac.bytes), english: mac.language === 0 });
    }
    return found;
  };
  let found = collect(16);
  if (found.length === 0) found = collect(1);
  const english = found.findIndex((entry) => entry.english);
  if (english > 0) [found[0], found[english]] = [found[english], found[0]];
  return [...new Set(found.map((entry) => entry.family).filter(Boolean))];
}

function readFaces(file: string): FontFaceInfo[] {
  let fd: number | undefined;
  try {
    fd = openSync(file, "r");
    const faces: FontFaceInfo[] = [];
    for (const [index, offset] of faceOffsets(fd).entries()) {
      const tables = tableDirectory(fd, offset);
      const name = tables.get("name");
      if (!name) continue;
      const families = familyNames(readAt(fd, name.offset, name.length));
      if (families.length === 0) continue;
      const os2 = tables.get("OS/2");
      const os2Head = os2 ? readAt(fd, os2.offset, 64) : undefined;
      // fsSelection bit 0 italic, bit 9 oblique (fontdb treats both as not normal).
      const selection = os2Head && os2Head.length >= 64 ? os2Head.readUInt16BE(62) : 0;
      faces.push({
        file,
        index,
        families,
        weight: os2Head ? os2Head.readUInt16BE(4) : 400,
        italic: (selection & 0x201) !== 0,
        stretch: os2Head ? os2Head.readUInt16BE(6) : 5,
        variable: tables.has("fvar"),
        outlines: tables.has("glyf") || tables.has("CFF ") || tables.has("CFF2"),
      });
    }
    return faces;
  } catch {
    return [];
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

/** Code points with a glyph, from the face's best Unicode cmap subtable (format 12, else 4). */
function readCodePoints(face: FontFaceInfo): Set<number> {
  const out = new Set<number>();
  let fd: number | undefined;
  try {
    fd = openSync(face.file, "r");
    const record = tableDirectory(fd, faceOffsets(fd)[face.index] ?? 0).get("cmap");
    if (!record) return out;
    const cmap = readAt(fd, record.offset, record.length);
    const subtables = Array.from({ length: cmap.readUInt16BE(2) }, (_, i) => ({
      platform: cmap.readUInt16BE(4 + i * 8),
      encoding: cmap.readUInt16BE(6 + i * 8),
      offset: cmap.readUInt32BE(8 + i * 8),
    })).filter((sub) => sub.platform === 0 || (sub.platform === 3 && (sub.encoding === 1 || sub.encoding === 10)));
    const format = (sub: { offset: number }) => cmap.readUInt16BE(sub.offset);
    const best = subtables.find((sub) => format(sub) === 12) ?? subtables.find((sub) => format(sub) === 4);
    if (!best) return out;
    const at = best.offset;
    if (format(best) === 12) {
      for (let g = 0; g < cmap.readUInt32BE(at + 12); g += 1) {
        const group = at + 16 + g * 12;
        const start = cmap.readUInt32BE(group);
        const glyph = cmap.readUInt32BE(group + 8);
        const end = Math.min(cmap.readUInt32BE(group + 4), MAX_CODE_POINT);
        for (let c = start; c <= end; c += 1) {
          if (glyph + c - start !== 0) out.add(c);
        }
      }
      return out;
    }
    const segments = cmap.readUInt16BE(at + 6) / 2;
    const ends = at + 14;
    const starts = ends + segments * 2 + 2;
    const deltas = starts + segments * 2;
    const ranges = deltas + segments * 2;
    for (let s = 0; s < segments; s += 1) {
      const end = cmap.readUInt16BE(ends + s * 2);
      const start = cmap.readUInt16BE(starts + s * 2);
      const delta = cmap.readInt16BE(deltas + s * 2);
      const rangeAt = ranges + s * 2;
      const range = cmap.readUInt16BE(rangeAt);
      for (let c = start; c <= end && c !== 0xffff; c += 1) {
        let glyph: number;
        if (range === 0) glyph = (c + delta) & 0xffff;
        else {
          const glyphAt = rangeAt + range + (c - start) * 2;
          glyph = glyphAt + 2 <= cmap.length ? cmap.readUInt16BE(glyphAt) : 0;
          if (glyph !== 0) glyph = (glyph + delta) & 0xffff;
        }
        if (glyph !== 0) out.add(c);
      }
    }
    return out;
  } catch {
    return out;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function fontFilesIn(dir: string, out: string[]): void {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) fontFilesIn(full, out);
    else if (entry.isFile() && FONT_EXTENSIONS.has(path.extname(entry.name).slice(1))) out.push(full);
  }
}

/** The folders fontdb 0.14 scans for system fonts on this OS (without fontconfig on Linux). */
function systemFontDirs(): string[] {
  const home = os.homedir();
  if (process.platform === "darwin") {
    let assets: string[] = [];
    try {
      assets = readdirSync("/System/Library/AssetsV2")
        .filter((name) => name.startsWith("com_apple_MobileAsset_Font"))
        .map((name) => path.join("/System/Library/AssetsV2", name));
    } catch {
      // No downloadable fonts folder.
    }
    return ["/Library/Fonts", "/System/Library/Fonts", ...assets, "/Network/Library/Fonts", path.join(home, "Library/Fonts")];
  }
  if (process.platform === "win32") {
    const profile = process.env.USERPROFILE ?? home;
    return [
      "C:\\Windows\\Fonts\\",
      path.join(profile, "AppData\\Local\\Microsoft\\Windows\\Fonts"),
      path.join(profile, "AppData\\Roaming\\Microsoft\\Windows\\Fonts"),
    ];
  }
  return ["/usr/share/fonts/", "/usr/local/share/fonts/", path.join(home, ".fonts"), path.join(home, ".local/share/fonts")];
}

const facesByFile = new Map<string, { stamp: string; faces: FontFaceInfo[] }>();
/** Keyed by face: a changed file is parsed again into new face objects, so no stamp is needed. */
const codePointsByFace = new WeakMap<FontFaceInfo, Set<number>>();

function stampOf(file: string): string {
  try {
    const stat = statSync(file);
    return `${stat.size}:${stat.mtimeMs}`;
  } catch {
    return "missing";
  }
}

function facesOf(file: string): FontFaceInfo[] {
  const stamp = stampOf(file);
  const hit = facesByFile.get(file);
  if (hit?.stamp === stamp) return hit.faces;
  const faces = readFaces(file);
  facesByFile.set(file, { stamp, faces });
  return faces;
}

/** Code points the face has a glyph for. Read once per face. */
export function faceCodePoints(face: FontFaceInfo): Set<number> {
  let codePoints = codePointsByFace.get(face);
  if (!codePoints) {
    codePoints = readCodePoints(face);
    codePointsByFace.set(face, codePoints);
  }
  return codePoints;
}

/** Faces in `files`, in order (collections expand to every face). */
export function facesInFiles(files: string[]): FontFaceInfo[] {
  return files.flatMap(facesOf);
}

/** One listing serves every measure, warning, and frame of an export started within this time. */
const CATALOG_TTL_MS = 2000;
let lastCatalog: { key: string; at: number; faces: FontFaceInfo[] } | undefined;

/**
 * Every face resvg loads for an export, in resvg's order: the given files (bundled Inter, then
 * document fonts), then system fonts. Folders are listed again after CATALOG_TTL_MS so newly
 * installed fonts show up; each file is parsed once per size and mtime.
 */
export function fontCatalog(fontFiles: string[]): FontFaceInfo[] {
  const key = fontFiles.join("\n");
  const now = Date.now();
  if (lastCatalog?.key === key && now - lastCatalog.at < CATALOG_TTL_MS) return lastCatalog.faces;
  const system: string[] = [];
  for (const dir of systemFontDirs()) fontFilesIn(dir, system);
  const faces = facesInFiles([...fontFiles, ...system]);
  lastCatalog = { key, at: now, faces };
  return faces;
}

/**
 * The face resvg picks for `family` at `weight` (CSS font matching, normal style and stretch),
 * or null when no loaded face has that family name. Names match exactly, as in resvg.
 */
export function matchFace(faces: FontFaceInfo[], family: string, weight: number): FontFaceInfo | null {
  let set = faces.filter((face) => face.families.includes(family));
  if (set.length === 0) return null;
  // Normal width, else the nearest narrower, else the nearest wider.
  const narrower = set.map((face) => face.stretch).filter((stretch) => stretch <= 5);
  const stretch = narrower.length ? Math.max(...narrower) : Math.min(...set.map((face) => face.stretch));
  set = set.filter((face) => face.stretch === stretch);
  if (set.some((face) => !face.italic)) set = set.filter((face) => !face.italic);
  const weights = set.map((face) => face.weight);
  let chosen: number;
  if (weights.includes(weight)) chosen = weight;
  else if (weight >= 400 && weight < 450 && weights.includes(500)) chosen = 500;
  else if (weight >= 450 && weight <= 500 && weights.includes(400)) chosen = 400;
  else if (weight <= 500) {
    const lighter = weights.filter((w) => w <= weight);
    chosen = lighter.length ? Math.max(...lighter) : Math.min(...weights);
  } else {
    const heavier = weights.filter((w) => w >= weight);
    chosen = heavier.length ? Math.min(...heavier) : Math.max(...weights);
  }
  return set.find((face) => face.weight === chosen) ?? null;
}
