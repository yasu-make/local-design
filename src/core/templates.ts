import { DEFAULTS } from "../constants.js";
import { DEFAULT_EXPORT_SIZES } from "./export-size.js";
import { editDistance } from "./keys.js";
import type { FrameInput } from "./types.js";

interface Named {
  id: string;
  label: string;
}

export interface DocumentTemplate extends Named {
  width: number;
  height: number;
  fill: string | null;
  /** Show the safe-area guide by default for frames of this size. */
  safeArea: boolean;
}

export interface ExportPreset extends Named {
  sizes: readonly string[];
}

export const DOCUMENT_TEMPLATES: readonly DocumentTemplate[] = [
  {
    id: "blank",
    label: "Blank",
    width: DEFAULTS.frameWidth,
    height: DEFAULTS.frameHeight,
    fill: DEFAULTS.frameFill,
    safeArea: false,
  },
  { id: "game-icon-512", label: "Game icon 512", width: 512, height: 512, fill: null, safeArea: true },
  // App Store icons must be opaque.
  { id: "app-store-1024", label: "App Store 1024", width: 1024, height: 1024, fill: "#ffffff", safeArea: true },
];

export const EXPORT_PRESETS: readonly ExportPreset[] = [
  { id: "roblox-512", label: "Roblox 512", sizes: ["512w"] },
  { id: "app-store-1024", label: "App Store 1024", sizes: ["1024w"] },
  { id: "1x-2x", label: "1x, 2x", sizes: DEFAULT_EXPORT_SIZES },
];

function slug(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

function findNamed<T extends Named>(items: readonly T[], raw: string, kind: string): T {
  const key = slug(raw);
  const hit = items.find((item) => item.id === key);
  if (hit) return hit;
  const closest = items
    .map((item) => ({ item, distance: editDistance(key, item.id) }))
    .sort((a, b) => a.distance - b.distance)[0];
  const suffix = closest && closest.distance <= 3 ? ` Did you mean "${closest.item.label}"?` : "";
  const names = items.map((item) => item.label).join(", ");
  throw new Error(`Unknown ${kind} ${JSON.stringify(raw)}.${suffix} Use one of: ${names}.`);
}

export function findTemplate(name: string): DocumentTemplate {
  return findNamed(DOCUMENT_TEMPLATES, name, "template");
}

export function findExportPreset(name: string): ExportPreset {
  return findNamed(EXPORT_PRESETS, name, "export preset");
}

/** Frame input for a template; defined fields in `overrides` win. */
export function templateFrame(name: string, overrides: FrameInput = {}): FrameInput {
  const { width, height, fill } = findTemplate(name);
  const explicit = Object.fromEntries(Object.entries(overrides).filter(([, value]) => value !== undefined));
  return { width, height, fill, ...explicit };
}

export function resolveCreateFrame(
  template: string | undefined,
  frame: FrameInput | false | undefined,
): FrameInput | false | undefined {
  if (template === undefined) return frame;
  if (frame === false) throw new Error("template cannot be combined with frame:false (--no-frame).");
  return templateFrame(template, frame);
}

/** A preset's single size for export_png; explicit size wins. */
export function presetSize(preset: string | undefined, size: string | undefined): string | undefined {
  if (preset === undefined) return size;
  const { label, sizes } = findExportPreset(preset);
  if (size !== undefined) return size;
  if (sizes.length !== 1) throw new Error(`Export preset "${label}" has ${sizes.length} sizes. Use export_all.`);
  return sizes[0];
}

/** A preset's sizes for export_all; explicit sizes win. */
export function presetSizes(preset: string | undefined, sizes: string[] | undefined): string[] | undefined {
  if (preset === undefined) return sizes;
  const found = findExportPreset(preset);
  return sizes ?? [...found.sizes];
}

export function showsSafeAreaByDefault(frame: { width: number; height: number }): boolean {
  return DOCUMENT_TEMPLATES.some(
    (template) => template.safeArea && template.width === frame.width && template.height === frame.height,
  );
}
