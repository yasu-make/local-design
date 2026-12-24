import { mimeForImageKind, sniffImageKind } from "../core/image-kind";
import { attr } from "../core/xml";

// A blob URL can also be opened as a same-origin document. Keep the supplied
// SVG inside an image context even then. Only copy its intrinsic dimensions.
function svgPreview(bytes: Uint8Array): Blob | null {
  const source = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  const root = new DOMParser().parseFromString(source, "image/svg+xml").documentElement;
  if (!(root instanceof SVGSVGElement) || root.querySelector("parsererror")) return null;
  const size = attr("width", root.getAttribute("width")) + attr("height", root.getAttribute("height"));
  const { width, height } = root.viewBox.baseVal;
  const box = width > 0 && height > 0 ? ` viewBox="0 0 ${width} ${height}"` : "";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg"${size}${box} preserveAspectRatio="none">` +
    `<image width="100%" height="100%" preserveAspectRatio="none" href="data:image/svg+xml,${encodeURIComponent(source)}"/></svg>`;
  return new Blob([svg], { type: "image/svg+xml" });
}

export function imagePreview(bytes: Uint8Array<ArrayBuffer>, declared?: string): Blob | null {
  const kind = declared === "image/svg+xml" ? "svg" : sniffImageKind(bytes);
  if (!kind || (declared !== undefined && declared !== mimeForImageKind(kind))) return null;
  return kind === "svg" ? svgPreview(bytes) : new Blob([bytes], { type: mimeForImageKind(kind) });
}

export function embeddedPreviewUrl(src: string): string {
  // An empty href selects the editor's placeholder, never the original data URL.
  const comma = src.indexOf(",");
  if (comma < 0) return "";
  const header = src.slice(5, comma).toLowerCase();
  const type = header.split(";")[0];
  if (!type.startsWith("image/")) return "";
  try {
    const data = decodeURIComponent(src.slice(comma + 1));
    const bytes = header.endsWith(";base64") ? decodeBase64(data) : new TextEncoder().encode(data);
    const blob = imagePreview(bytes, type);
    return blob ? URL.createObjectURL(blob) : "";
  } catch {
    return "";
  }
}

function decodeBase64(data: string) {
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
