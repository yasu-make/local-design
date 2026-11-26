import { floodFromColor } from "./color.js";
import { attr } from "./xml.js";
import type { NoisePaint, PatternPaint } from "./types.js";

function fillOf(color: string): string {
  const { color: hex, opacity } = floodFromColor(color);
  return `${attr("fill", hex)}${opacity < 1 ? attr("fill-opacity", opacity) : ""}`;
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/**
 * Screen tone in user space (the node's local coordinates), so the dot size stays the same
 * however large the shape is. Dots use a staggered (half-drop) layout like printed halftone.
 */
export function patternXml(id: string, paint: PatternPaint): string {
  const size = paint.size ?? 12;
  const angle = paint.angle ?? 45;
  const back = paint.background ? `<rect width="${size}" height="${size}"${fillOf(paint.background)}/>` : "";
  const mark = fillOf(paint.color);
  let marks = "";
  if (paint.kind === "dots") {
    const r = round3((size * (paint.weight ?? 0.5)) / 2);
    const h = size / 2;
    marks = [
      [h, h],
      [0, 0],
      [size, 0],
      [0, size],
      [size, size],
    ]
      .map(([cx, cy]) => `<circle cx="${cx}" cy="${cy}" r="${r}"${mark}/>`)
      .join("");
    // Half-drop: corners + center gives a 45° grid; the pattern angle rotates it further.
  } else {
    const t = round3(size * (paint.weight ?? 0.3));
    marks = `<rect x="0" y="${round3((size - t) / 2)}" width="${size}" height="${t}"${mark}/>`;
    if (paint.kind === "grid") marks += `<rect x="${round3((size - t) / 2)}" y="0" width="${t}" height="${size}"${mark}/>`;
  }
  const rotate = angle ? ` patternTransform="rotate(${round3(angle)})"` : "";
  return `<pattern id="${id}" patternUnits="userSpaceOnUse" width="${size}" height="${size}"${rotate}>${back}${marks}</pattern>`;
}

/**
 * Base color plus grain: fractal noise turned gray, squeezed toward mid gray by `amount`,
 * and overlay-blended onto the color (mid gray leaves it unchanged). Tiles seamlessly.
 */
export function noiseXml(id: string, paint: NoisePaint): string {
  const tile = 256;
  const amount = Math.max(0, Math.min(1, paint.amount ?? 0.35));
  const frequency = round3(1 / Math.max(0.25, paint.scale ?? 2) / 2);
  const slope = round3(amount);
  const intercept = round3(0.5 - amount / 2);
  const { color, opacity } = floodFromColor(paint.color);
  const filterId = `${id}-f`;
  const filter = `<filter id="${filterId}" x="0" y="0" width="${tile}" height="${tile}" filterUnits="userSpaceOnUse" color-interpolation-filters="sRGB"><feFlood${attr("flood-color", color)} result="base"/><feTurbulence type="fractalNoise" baseFrequency="${frequency}" numOctaves="2" seed="${paint.seed ?? 1}" stitchTiles="stitch" result="n"/><feColorMatrix in="n" type="matrix" values="1 0 0 0 0 1 0 0 0 0 1 0 0 0 0 0 0 0 0 1" result="g"/><feComponentTransfer in="g" result="grain"><feFuncR type="linear" slope="${slope}" intercept="${intercept}"/><feFuncG type="linear" slope="${slope}" intercept="${intercept}"/><feFuncB type="linear" slope="${slope}" intercept="${intercept}"/></feComponentTransfer><feBlend in="grain" in2="base" mode="overlay"/></filter>`;
  const alpha = opacity < 1 ? attr("opacity", opacity) : "";
  return `${filter}<pattern id="${id}" patternUnits="userSpaceOnUse" width="${tile}" height="${tile}"><rect width="${tile}" height="${tile}" filter="url(#${filterId})"${alpha}/></pattern>`;
}
