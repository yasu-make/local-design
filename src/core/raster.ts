import { Resvg } from "@resvg/resvg-js";
import { PNG } from "pngjs";
import { isDataUrl } from "./image-href.js";
import { mimeForImageKind, sniffImageKind, type ImageKind } from "./image-kind.js";
import { AssetPathError, embedImageSrc } from "./images.js";
import { svgNeedsFonts } from "./png.js";

export interface RgbaImage {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

const MAX_DECODE_SIDE = 4096;

function pngToRgba(png: PNG): RgbaImage {
  return {
    width: png.width,
    height: png.height,
    data: new Uint8ClampedArray(png.data.buffer, png.data.byteOffset, png.data.byteLength),
  };
}

function decodePngBytes(bytes: Buffer): RgbaImage {
  return pngToRgba(PNG.sync.read(bytes));
}

function jpegSize(bytes: Buffer): { width: number; height: number } | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let offset = 2;
  while (offset + 9 < bytes.length) {
    if (bytes[offset] !== 0xff) return null;
    const marker = bytes[offset + 1];
    if (marker === 0xda) return null;
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: bytes.readUInt16BE(offset + 5), width: bytes.readUInt16BE(offset + 7) };
    }
    const length = bytes.readUInt16BE(offset + 2);
    offset += 2 + length;
  }
  return null;
}

function gifSize(bytes: Buffer): { width: number; height: number } | null {
  if (bytes.length < 10) return null;
  return { width: bytes.readUInt16LE(6), height: bytes.readUInt16LE(8) };
}

function webpSize(bytes: Buffer): { width: number; height: number } | null {
  if (bytes.length < 30) return null;
  const tag = bytes.toString("ascii", 12, 16);
  if (tag === "VP8X") {
    return {
      width: 1 + bytes[24] + (bytes[25] << 8) + (bytes[26] << 16),
      height: 1 + bytes[27] + (bytes[28] << 8) + (bytes[29] << 16),
    };
  }
  if (tag === "VP8 ") {
    return {
      width: bytes.readUInt16LE(26) & 0x3fff,
      height: bytes.readUInt16LE(28) & 0x3fff,
    };
  }
  if (tag === "VP8L") {
    const bits = bytes.readUInt32LE(21);
    return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
  }
  return null;
}

function pngSize(bytes: Buffer): { width: number; height: number } | null {
  if (bytes.length < 24) return null;
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

function imageSize(bytes: Buffer, kind: ImageKind): { width: number; height: number } | null {
  if (kind === "png") return pngSize(bytes);
  if (kind === "jpeg") return jpegSize(bytes);
  if (kind === "gif") return gifSize(bytes);
  if (kind === "webp") return webpSize(bytes);
  return null;
}

function rasterizeEmbedded(bytes: Buffer, mime: string, size?: { width: number; height: number }): Buffer {
  const href = `data:${mime};base64,${bytes.toString("base64")}`;
  const box = size
    ? ` width="${size.width}" height="${size.height}"`
    : "";
  const imageSizeAttr = size ? ` width="${size.width}" height="${size.height}"` : "";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg"${box}><image href="${href}"${imageSizeAttr}/></svg>`;
  const rendered = new Resvg(svg, {
    fitTo: { mode: "original" },
    font: { loadSystemFonts: false, defaultFontFamily: "sans-serif" },
  }).render();
  return Buffer.from(rendered.asPng());
}

function decodeViaResvg(bytes: Buffer, kind: ImageKind): RgbaImage {
  if (kind === "svg") {
    const rendered = new Resvg(bytes, {
      fitTo: { mode: "original" },
      font: { loadSystemFonts: svgNeedsFonts(bytes.toString("utf8")), defaultFontFamily: "sans-serif" },
    }).render();
    return decodePngBytes(Buffer.from(rendered.asPng()));
  }
  const size = imageSize(bytes, kind) ?? undefined;
  if (size && (size.width > MAX_DECODE_SIDE || size.height > MAX_DECODE_SIDE)) {
    throw new Error(`Image is too large to vectorize (${size.width}×${size.height}). Maximum side is ${MAX_DECODE_SIDE}px.`);
  }
  return decodePngBytes(rasterizeEmbedded(bytes, mimeForImageKind(kind), size));
}

export function decodeImageBytes(bytes: Buffer): RgbaImage {
  const kind = sniffImageKind(bytes);
  if (!kind) {
    throw new AssetPathError("File is not a PNG, JPEG, GIF, WebP, or SVG image");
  }
  if (kind === "png") {
    const rgba = decodePngBytes(bytes);
    if (rgba.width > MAX_DECODE_SIDE || rgba.height > MAX_DECODE_SIDE) {
      throw new Error(
        `Image is too large to vectorize (${rgba.width}×${rgba.height}). Maximum side is ${MAX_DECODE_SIDE}px.`,
      );
    }
    return rgba;
  }
  return decodeViaResvg(bytes, kind);
}

export function parseDataUrl(src: string): { mime: string; bytes: Buffer } {
  const match = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(src.trim());
  if (!match) throw new Error("Invalid data URL");
  const mime = match[1] || "application/octet-stream";
  const payload = match[3] ?? "";
  const bytes = match[2]
    ? Buffer.from(payload, "base64")
    : Buffer.from(decodeURIComponent(payload), "utf8");
  return { mime, bytes };
}

export async function loadImageRaster(
  src: string,
  documentPath: string,
  extraRoots: string[] = [],
): Promise<RgbaImage> {
  const trimmed = src.trim();
  if (!trimmed) throw new AssetPathError("Image src is empty");
  if (isDataUrl(trimmed)) {
    return decodeImageBytes(parseDataUrl(trimmed).bytes);
  }
  const embedded = await embedImageSrc(trimmed, documentPath, extraRoots);
  if (isDataUrl(embedded)) {
    return decodeImageBytes(parseDataUrl(embedded).bytes);
  }
  throw new Error("Could not read image src as bytes");
}
