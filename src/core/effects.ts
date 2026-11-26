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
    } else if (effect.type === "outerStroke") {
      pad = Math.max(pad, effect.width);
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
  const spread =
    spreadAmount > 0
      ? `<feMorphology in="SourceAlpha" operator="dilate" radius="${spreadAmount}" result="${result}-spread"/>`
      : "";
  const src = spreadAmount > 0 ? `${result}-spread` : "SourceAlpha";
  const blur = Math.max(0, effect.blur);
  return `${spread}<feOffset in="${src}" dx="${effect.x}" dy="${effect.y}" result="${result}-off"/><feGaussianBlur in="${result}-off" stdDeviation="${blur}" result="${result}-blur"/><feFlood flood-color="${escapeXml(color)}" flood-opacity="${opacity}" result="${result}-color"/><feComposite in="${result}-color" in2="${result}-blur" operator="in" result="${result}"/>`;
}

function outerGlowXml(effect: Extract<Effect, { type: "outerGlow" }>, result: string): string {
  const { color, opacity } = flood(effect.color, effect.opacity);
  const spreadAmount = effect.spread ?? 0;
  const blur = Math.max(0, effect.blur);
  const spread =
    spreadAmount > 0
      ? `<feMorphology in="SourceAlpha" operator="dilate" radius="${spreadAmount}" result="${result}-spread"/>`
      : "";
  const src = spreadAmount > 0 ? `${result}-spread` : "SourceAlpha";
  return `${spread}<feGaussianBlur in="${src}" stdDeviation="${blur}" result="${result}-blur"/><feFlood flood-color="${escapeXml(color)}" flood-opacity="${opacity}" result="${result}-color"/><feComposite in="${result}-color" in2="${result}-blur" operator="in" result="${result}-glow"/><feComposite in="${result}-glow" in2="SourceAlpha" operator="out" result="${result}"/>`;
}

function innerShadowXml(
  effect: Extract<Effect, { type: "innerShadow" | "innerGlow" }>,
  result: string,
  dx: number,
  dy: number,
): string {
  const { color, opacity } = flood(effect.color, effect.opacity);
  const spreadAmount = effect.spread ?? 0;
  const spread =
    spreadAmount > 0
      ? `<feMorphology in="SourceAlpha" operator="erode" radius="${spreadAmount}" result="${result}-erode"/>`
      : "";
  const alpha = spreadAmount > 0 ? `${result}-erode` : "SourceAlpha";
  const blur = Math.max(0, effect.blur);
  return `${spread}<feOffset in="${alpha}" dx="${dx}" dy="${dy}" result="${result}-off"/><feGaussianBlur in="${result}-off" stdDeviation="${blur}" result="${result}-blur"/><feComposite in="${result}-blur" in2="SourceAlpha" operator="arithmetic" k2="-1" k3="1" result="${result}-cut"/><feFlood flood-color="${escapeXml(color)}" flood-opacity="${opacity}" result="${result}-color"/><feComposite in="${result}-color" in2="${result}-cut" operator="in" result="${result}"/>`;
}

/** One filter: each effect reads SourceAlpha/SourceGraphic, outers behind, inners on top. */
export function effectsFilterXml(
  id: string,
  effects: Effect[],
  width: number,
  height: number,
  paintSource = true,
): string | null {
  if (!effects.some((effect) => effect.type !== "outerStroke")) return null;
  const pad = effectPad(effects);
  const region = filterRegion(width, height, pad);
  const parts: string[] = [];
  const outer: string[] = [];
  const inner: string[] = [];
  let layerBlur = 0;
  let index = 0;
  for (const effect of effects) {
    const result = `e${index}`;
    index += 1;
    if (effect.type === "layerBlur") {
      layerBlur += effect.blur;
      continue;
    }
    if (effect.type === "outerStroke") continue;
    if (effect.type === "dropShadow") {
      parts.push(dropShadowXml(effect, result));
      outer.push(result);
    } else if (effect.type === "outerGlow") {
      parts.push(outerGlowXml(effect, result));
      outer.push(result);
    } else if (effect.type === "innerShadow") {
      parts.push(innerShadowXml(effect, result, effect.x, effect.y));
      inner.push(result);
    } else {
      parts.push(innerShadowXml(effect, result, 0, 0));
      inner.push(result);
    }
  }
  const graphic = paintSource ? ["SourceGraphic"] : [];
  const merge = [...outer, ...graphic, ...inner]
    .map((name) => `<feMergeNode in="${name}"/>`)
    .join("");
  if (layerBlur > 0) {
    parts.push(`<feMerge result="merged">${merge}</feMerge>`);
    parts.push(`<feGaussianBlur in="merged" stdDeviation="${layerBlur}"/>`);
  } else {
    parts.push(`<feMerge>${merge}</feMerge>`);
  }
  return `<filter id="${escapeXml(id)}" ${region}>${parts.join("")}</filter>`;
}

/** @deprecated kept for single-effect call sites in tests */
export function effectFilterXml(id: string, effect: Effect, width: number, height: number, minPad = 0): string {
  const xml = effectsFilterXml(id, [effect], width + minPad, height + minPad);
  return xml ?? "";
}
