import { floodFromColor } from "./color.js";
import { attr } from "./xml.js";
import type { ColorAdjust, Vignette } from "./types.js";

export function hasAdjust(adjust: ColorAdjust | null | undefined): adjust is ColorAdjust {
  if (!adjust) return false;
  return Boolean(
    adjust.brightness || adjust.contrast || adjust.saturation || adjust.hue || (adjust.tint && adjust.tint.amount > 0),
  );
}

function round4(value: number): number {
  return Math.round(value * 10000) / 10000;
}

/**
 * Color grading filter in sRGB: saturation (feColorMatrix saturate), hue (hueRotate),
 * brightness/contrast (feComponentTransfer linear), then tint (mix toward a flood color).
 * Region is in user space so blur-free grading never clips the content.
 */
export function adjustFilterXml(
  id: string,
  adjust: ColorAdjust,
  region: null | { x: number; y: number; width: number; height: number },
): string {
  const parts: string[] = [];
  let last = "SourceGraphic";
  const step = (xml: (input: string, result: string) => string) => {
    const result = `a${parts.length}`;
    parts.push(xml(last, result));
    last = result;
  };
  if (adjust.saturation) {
    const value = round4(Math.max(0, 1 + adjust.saturation));
    step((input, result) => `<feColorMatrix in="${input}" type="saturate" values="${value}" result="${result}"/>`);
  }
  if (adjust.hue) {
    const value = round4(adjust.hue);
    step((input, result) => `<feColorMatrix in="${input}" type="hueRotate" values="${value}" result="${result}"/>`);
  }
  if (adjust.brightness || adjust.contrast) {
    const slope = round4(1 + (adjust.contrast ?? 0));
    const intercept = round4(0.5 * (1 - slope) + (adjust.brightness ?? 0));
    const fn = (channel: string) => `<feFunc${channel} type="linear" slope="${slope}" intercept="${intercept}"/>`;
    step(
      (input, result) =>
        `<feComponentTransfer in="${input}" result="${result}">${fn("R")}${fn("G")}${fn("B")}</feComponentTransfer>`,
    );
  }
  if (adjust.tint && adjust.tint.amount > 0) {
    const { color, opacity } = floodFromColor(adjust.tint.color);
    const amount = round4(Math.min(1, adjust.tint.amount * opacity));
    const flood = `t${parts.length}`;
    step(
      (input, result) =>
        `<feFlood${attr("flood-color", color)} result="${flood}-c"/><feComposite in="${flood}-c" in2="${input}" operator="in" result="${flood}"/><feComposite in="${input}" in2="${flood}" operator="arithmetic" k2="${round4(1 - amount)}" k3="${amount}" result="${result}"/>`,
    );
  }
  const bounds = region
    ? `filterUnits="userSpaceOnUse" x="${region.x}" y="${region.y}" width="${region.width}" height="${region.height}"`
    : 'filterUnits="objectBoundingBox"';
  return `<filter id="${id}" ${bounds} color-interpolation-filters="sRGB">${parts.join("")}</filter>`;
}

/** Radial overlay that darkens toward the corners. Gradient is in the frame's bounding box. */
export function vignetteXml(id: string, vignette: Vignette, width: number, height: number): { defs: string; body: string } {
  const { color, opacity } = floodFromColor(vignette.color ?? "#000000");
  const amount = round4(Math.max(0, Math.min(1, vignette.amount)) * opacity);
  // r = 0.7072 reaches the corners of the unit box; size marks where darkening starts.
  const start = round4(Math.max(0, Math.min(0.999, vignette.size ?? 0.5)));
  const defs = `<radialGradient id="${id}" gradientUnits="objectBoundingBox" cx="0.5" cy="0.5" r="0.7072"><stop offset="0"${attr("stop-color", color)} stop-opacity="0"/><stop offset="${start}"${attr("stop-color", color)} stop-opacity="0"/><stop offset="1"${attr("stop-color", color)} stop-opacity="${amount}"/></radialGradient>`;
  const body = `<rect data-frame-vignette="true" x="0" y="0" width="${width}" height="${height}" fill="url(#${id})" pointer-events="none"/>`;
  return { defs, body };
}
