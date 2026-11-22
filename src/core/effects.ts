import { floodFromColor } from "./color.js";
import type { Effect } from "./types.js";

function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

export function effectPad(effects: Effect[]): number {
  let pad = 0;
  for (const effect of effects) {
    if (effect.type === "dropShadow") {
      pad = Math.max(pad, Math.abs(effect.x) + Math.abs(effect.y) + effect.blur * 3 + (effect.spread ?? 0));
    } else if (effect.type === "outerGlow") {
      pad = Math.max(pad, effect.blur * 3 + (effect.spread ?? 0));
    } else if (effect.type === "innerShadow" || effect.type === "innerGlow") {
      pad = Math.max(pad, 4);
    } else if (effect.type === "layerBlur") {
      pad = Math.max(pad, effect.blur * 3);
    }
  }
  return Math.ceil(pad);
}

function flood(color: string, opacity?: number): { color: string; opacity: number } {
  return floodFromColor(color, opacity ?? 1);
}

function filterRegion(width: number, height: number, pad: number): string {
  const extra = Math.max(pad, 8);
  return `x="${-extra}" y="${-extra}" width="${width + extra * 2}" height="${height + extra * 2}" filterUnits="userSpaceOnUse"`;
}

function dropShadowXml(effect: Extract<Effect, { type: "dropShadow" }>, result: string): string {
  const { color, opacity } = flood(effect.color, effect.opacity);
  const spreadAmount = effect.spread ?? 0;
  const spread = spreadAmount > 0 ? `<feMorphology in="SourceAlpha" operator="dilate" radius="${spreadAmount}" result="${result}-spread"/>` : "";
  const src = spreadAmount > 0 ? `${result}-spread` : "SourceAlpha";
  return `${spread}<feOffset in="${src}" dx="${effect.x}" dy="${effect.y}" result="${result}-off"/><feGaussianBlur in="${result}-off" stdDeviation="${effect.blur}" result="${result}-blur"/><feFlood flood-color="${escapeXml(color)}" flood-opacity="${opacity}" result="${result}-color"/><feComposite in="${result}-color" in2="${result}-blur" operator="in" result="${result}"/>`;
}

function outerGlowXml(effect: Extract<Effect, { type: "outerGlow" }>, result: string): string {
  const { color, opacity } = flood(effect.color, effect.opacity);
  const spreadAmount = effect.spread ?? 0;
  const spread = spreadAmount > 0 ? `<feMorphology in="SourceAlpha" operator="dilate" radius="${spreadAmount}" result="${result}-spread"/>` : "";
  const src = spreadAmount > 0 ? `${result}-spread` : "SourceAlpha";
  return `${spread}<feGaussianBlur in="${src}" stdDeviation="${effect.blur}" result="${result}-blur"/><feFlood flood-color="${escapeXml(color)}" flood-opacity="${opacity}" result="${result}-color"/><feComposite in="${result}-color" in2="${result}-blur" operator="in" result="${result}"/>`;
}

function innerShadowXml(
  effect: Extract<Effect, { type: "innerShadow" | "innerGlow" }>,
  result: string,
  dx: number,
  dy: number,
): string {
  const { color, opacity } = flood(effect.color, effect.opacity);
  const spreadAmount = effect.spread ?? 0;
  const spread = spreadAmount > 0 ? `<feMorphology in="SourceAlpha" operator="erode" radius="${spreadAmount}" result="${result}-erode"/>` : "";
  const alpha = spreadAmount > 0 ? `${result}-erode` : "SourceAlpha";
  return `${spread}<feOffset in="${alpha}" dx="${dx}" dy="${dy}" result="${result}-off"/><feGaussianBlur in="${result}-off" stdDeviation="${effect.blur}" result="${result}-blur"/><feComposite in="${result}-blur" in2="SourceAlpha" operator="arithmetic" k2="-1" k3="1" result="${result}-cut"/><feFlood flood-color="${escapeXml(color)}" flood-opacity="${opacity}" result="${result}-color"/><feComposite in="${result}-color" in2="${result}-cut" operator="in" result="${result}"/>`;
}

export function effectFilterXml(id: string, effect: Effect, width: number, height: number, minPad = 0): string {
  const pad = Math.max(minPad, effectPad([effect]));
  const region = filterRegion(width, height, pad);
  if (effect.type === "layerBlur") {
    return `<filter id="${escapeXml(id)}" ${region}><feGaussianBlur in="SourceGraphic" stdDeviation="${effect.blur}"/></filter>`;
  }
  if (effect.type === "dropShadow") {
    return `<filter id="${escapeXml(id)}" ${region}>${dropShadowXml(effect, "fx")}<feMerge><feMergeNode in="fx"/><feMergeNode in="SourceGraphic"/></feMerge></filter>`;
  }
  if (effect.type === "outerGlow") {
    return `<filter id="${escapeXml(id)}" ${region}>${outerGlowXml(effect, "fx")}<feMerge><feMergeNode in="fx"/><feMergeNode in="SourceGraphic"/></feMerge></filter>`;
  }
  if (effect.type === "innerShadow") {
    return `<filter id="${escapeXml(id)}" ${region}>${innerShadowXml(effect, "fx", effect.x, effect.y)}<feComposite in="fx" in2="SourceGraphic" operator="over"/></filter>`;
  }
  return `<filter id="${escapeXml(id)}" ${region}>${innerShadowXml(effect, "fx", 0, 0)}<feComposite in="fx" in2="SourceGraphic" operator="over"/></filter>`;
}
