export type ImageKind = "png" | "jpeg" | "gif" | "webp" | "svg";

const MIME: Record<ImageKind, string> = {
  png: "image/png",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
};

export function mimeForImageKind(kind: ImageKind): string {
  return MIME[kind];
}

/** Detect image type from magic bytes. SVG is accepted only as XML/SVG text. */
export function sniffImageKind(bytes: Uint8Array): ImageKind | null {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return "png";
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "jpeg";
  }
  if (bytes.length >= 6) {
    const header = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3], bytes[4], bytes[5]);
    if (header === "GIF87a" || header === "GIF89a") return "gif";
  }
  if (bytes.length >= 12) {
    const riff = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
    const webp = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
    if (riff === "RIFF" && webp === "WEBP") return "webp";
  }
  const head = new TextDecoder("utf-8").decode(bytes.slice(0, Math.min(bytes.length, 1024))).trimStart();
  if (head.startsWith("<svg") || /^<\?xml\b[\s\S]*<svg/i.test(head)) return "svg";
  return null;
}
