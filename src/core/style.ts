import { assertStylePatchKeys, STYLE_KINDS } from "./keys.js";
import { glowTokenSchema, HEX_COLOR, MAX_TOKENS, outlineTokenSchema, tokenNameIssue } from "./schema.js";
import type {
  DesignDocument,
  DesignNode,
  NodeType,
  OuterGlowEffect,
  StyleKind,
  StylePatch,
  StyleTokens,
  StyleUse,
  StyleUsePatch,
} from "./types.js";

/**
 * Style tokens: `doc.style` holds named colors, outlines, and glows. A node's `use` binds its
 * fill / stroke / outline / outer glow to a token. syncStyle writes the token values into the
 * node's real properties on every commit and before export, so renderers only see concrete values.
 */

type UseKey = keyof StyleUse;

const USE_KIND: Record<UseKey, StyleKind> = { fill: "colors", stroke: "colors", outline: "outlines", glow: "glows" };
const KIND_LABEL: Record<StyleKind, string> = { colors: "color", outlines: "outline", glows: "glow" };

/** Node properties each binding writes. Patching one of them without `use` detaches that binding. */
function boundProps(type: NodeType, key: UseKey): readonly string[] {
  if (key === "outline") return type === "group" ? ["outline"] : ["stroke", "strokeWidth"];
  if (key === "glow") return ["effects"];
  return [key];
}

function bindingIssue(node: DesignNode, use: StyleUse): string | null {
  if (use.fill && (node.type === "line" || node.type === "image" || node.type === "group")) {
    return `use.fill on ${node.type} ${node.id}: ${node.type} nodes have no fill`;
  }
  if (use.stroke && node.type === "group") return `use.stroke on group ${node.id}: use outline for groups`;
  if (use.stroke && use.outline && node.type !== "group") {
    return `use.stroke and use.outline both set the stroke of ${node.id}; keep one`;
  }
  return null;
}

/** Bindings with null keys dropped; undefined when none are left. */
export function cleanUse(use: StyleUsePatch | null | undefined): StyleUse | undefined {
  if (!use) return undefined;
  const out: StyleUse = {};
  for (const key of ["fill", "stroke", "outline", "glow"] as const) {
    const name = use[key];
    if (typeof name === "string") out[key] = name;
  }
  return Object.keys(out).length ? out : undefined;
}

/**
 * Bindings after a patch: `use` merges key by key (null unbinds, keeping the current value),
 * `use: null` drops all, and patching a bound property without naming it in `use` detaches it.
 */
export function patchedUse(node: DesignNode, patch: Record<string, unknown>): StyleUse | undefined {
  const given = patch.use as StyleUsePatch | null | undefined;
  const merged: StyleUsePatch = given === null ? {} : { ...node.use, ...given };
  for (const key of Object.keys(merged) as UseKey[]) {
    if (given && Object.hasOwn(given, key)) continue;
    if (boundProps(node.type, key).some((prop) => Object.hasOwn(patch, prop))) delete merged[key];
  }
  return cleanUse(merged);
}

function eachNode(doc: DesignDocument, visit: (node: DesignNode) => void): void {
  const walk = (nodes: DesignNode[]) => {
    for (const node of nodes) {
      visit(node);
      if (node.type === "group") walk(node.children);
    }
  };
  for (const page of doc.pages) for (const frame of page.frames) walk(frame.children);
}

function token<T>(record: Record<string, T> | undefined, name: string): T | undefined {
  return record && Object.hasOwn(record, name) ? record[name] : undefined;
}

/** Error messages list at most this many tokens and users each, so huge documents keep short errors. */
const LIST_LIMIT = 10;

function listSome(items: Iterable<string>, separator = ", "): string {
  const all = [...items];
  const shown = all.slice(0, LIST_LIMIT).join(separator);
  return all.length > LIST_LIMIT ? `${shown}${separator}… ${all.length - LIST_LIMIT} more` : shown;
}

class MissingTokens {
  private readonly users = new Map<string, Set<string>>();

  add(kind: StyleKind, name: string, user: string): void {
    // Bindings are resolved before the document schema checks names, so cut long ones here.
    const key = `${KIND_LABEL[kind]} "${name.slice(0, 40)}"`;
    const set = this.users.get(key) ?? new Set<string>();
    set.add(user);
    this.users.set(key, set);
  }

  get size(): number {
    return this.users.size;
  }

  message(): string {
    const parts = [...this.users].map(([key, users]) => `${key} (used by ${listSome(users)})`);
    return `Missing style tokens: ${listSome(parts, "; ")}. Add them with set_style or unbind with use.`;
  }
}

function resolveColorRef(style: StyleTokens, ref: string, user: string, missing: MissingTokens): string | null {
  if (HEX_COLOR.test(ref)) return ref;
  const color = token(style.colors, ref);
  if (color === undefined) missing.add("colors", ref, user);
  return color ?? null;
}

function glowEffect(style: StyleTokens, name: string, user: string, missing: MissingTokens): OuterGlowEffect | null {
  const glow = token(style.glows, name);
  if (!glow) {
    missing.add("glows", name, user);
    return null;
  }
  const color = resolveColorRef(style, glow.color, user, missing);
  if (!color) return null;
  return { type: "outerGlow", blur: glow.blur, spread: glow.spread ?? 0, color, opacity: glow.opacity ?? 1 };
}

function applyBindings(node: DesignNode, style: StyleTokens, missing: MissingTokens): void {
  const use = node.use!;
  const target = node as DesignNode & Record<string, unknown>;
  for (const key of ["fill", "stroke"] as const) {
    const name = use[key];
    if (!name) continue;
    const color = token(style.colors, name);
    if (color === undefined) missing.add("colors", name, node.id);
    else target[key] = color;
  }
  if (use.outline) {
    const outline = token(style.outlines, use.outline);
    if (!outline) missing.add("outlines", use.outline, node.id);
    const color = outline && resolveColorRef(style, outline.color, node.id, missing);
    if (color && node.type === "group") node.outline = { ...node.outline, stroke: color, strokeWidth: outline.width };
    else if (color) {
      target.stroke = color;
      target.strokeWidth = outline.width;
    }
  }
  if (use.glow) {
    const effect = glowEffect(style, use.glow, node.id, missing);
    if (effect) {
      const effects = [...(node.effects ?? [])];
      const index = effects.findIndex((item) => item.type === "outerGlow");
      if (index === -1) effects.push(effect);
      else effects[index] = effect;
      node.effects = effects;
    }
  }
}

/** The color each outline and glow token refers to, labeled like `outline "line"`. */
function tokenColorRefs(style: StyleTokens): Array<{ label: string; color: string }> {
  return (["outlines", "glows"] as const).flatMap((kind) =>
    Object.entries(style[kind] ?? {}).map(([name, value]) => ({ label: `${KIND_LABEL[kind]} "${name}"`, color: value.color })),
  );
}

function resolvedKey(node: DesignNode): string {
  const record = node as DesignNode & Record<string, unknown>;
  return JSON.stringify([record.fill, record.stroke, record.strokeWidth, record.outline, record.effects]);
}

/**
 * Write token values into every bound node, in place. Returns the ids of nodes whose values
 * changed. Throws on bindings to missing tokens, listing the nodes that use them.
 */
export function resolveStyle(doc: DesignDocument): string[] {
  const bound: DesignNode[] = [];
  eachNode(doc, (node) => {
    if (node.use) bound.push(node);
  });
  if (!bound.length && !doc.style) return [];
  const style = doc.style ?? {};
  const missing = new MissingTokens();
  for (const { label, color } of tokenColorRefs(style)) resolveColorRef(style, color, label, missing);
  const changed: string[] = [];
  for (const node of bound) {
    const issue = bindingIssue(node, node.use!);
    if (issue) throw new Error(issue);
    const before = resolvedKey(node);
    applyBindings(node, style, missing);
    if (resolvedKey(node) !== before) changed.push(node.id);
  }
  if (missing.size) throw new Error(missing.message());
  return changed;
}

/** resolveStyle for pipelines: returns the document. A no-op without tokens or bindings. */
export function syncStyle(doc: DesignDocument): DesignDocument {
  resolveStyle(doc);
  return doc;
}

export type StyleUsage = Record<StyleKind, Record<string, string[]>>;

/** Node ids per token. A color also lists nodes that reach it through an outline or glow token. */
export function styleUsage(doc: DesignDocument): StyleUsage {
  const usage: StyleUsage = { colors: Object.create(null), outlines: Object.create(null), glows: Object.create(null) };
  const style = doc.style ?? {};
  const add = (kind: StyleKind, name: string, id: string) => {
    const list = (usage[kind][name] ??= []);
    // Each node is visited once, so a repeat can only be the node just added (constant time).
    if (list[list.length - 1] !== id) list.push(id);
  };
  eachNode(doc, (node) => {
    if (!node.use) return;
    for (const key of Object.keys(node.use) as UseKey[]) {
      const name = node.use[key]!;
      add(USE_KIND[key], name, node.id);
      const via = key === "outline" ? token(style.outlines, name) : key === "glow" ? token(style.glows, name) : undefined;
      if (via && !HEX_COLOR.test(via.color)) add("colors", via.color, node.id);
    }
  });
  return usage;
}

function assertTokenValue(kind: StyleKind, name: string, value: unknown): void {
  const where = `style.${kind}.${name}`;
  if (kind === "colors") {
    if (typeof value !== "string" || !HEX_COLOR.test(value)) throw new Error(`${where} must be #RGB, #RRGGBB, or #RRGGBBAA`);
    return;
  }
  const parsed = (kind === "outlines" ? outlineTokenSchema : glowTokenSchema).safeParse(value);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new Error(`${where}${issue.path.length ? `.${issue.path.join(".")}` : ""}: ${issue.message}`);
  }
}

/**
 * Merge a token patch into doc.style in place (null deletes). Deleting a token that nodes or
 * other tokens still use throws and lists them. Empty kinds and an empty style are removed.
 */
export function applyStylePatch(doc: DesignDocument, patch: StylePatch): void {
  assertStylePatchKeys(patch as Record<string, unknown>);
  const style: StyleTokens = structuredClone(doc.style ?? {});
  const deleted: Array<[StyleKind, string]> = [];
  for (const kind of STYLE_KINDS) {
    const changes = patch[kind];
    if (!changes) continue;
    const tokens: Record<string, unknown> = (style[kind] ??= {});
    for (const [name, value] of Object.entries(changes)) {
      const issue = tokenNameIssue(name);
      if (issue) throw new Error(`style.${kind}: ${issue}`);
      if (value === null) {
        if (Object.hasOwn(tokens, name)) deleted.push([kind, name]);
        delete tokens[name];
        continue;
      }
      assertTokenValue(kind, name, value);
      tokens[name] = structuredClone(value);
    }
    if (Object.keys(tokens).length > MAX_TOKENS) throw new Error(`style.${kind}: at most ${MAX_TOKENS} tokens`);
    if (!Object.keys(tokens).length) delete style[kind];
  }
  if (deleted.length) {
    const usage = styleUsage(doc);
    const blocked = deleted.flatMap(([kind, name]) => {
      const viaTokens = kind === "colors" ? tokenColorRefs(style).filter((ref) => ref.color === name) : [];
      const users = [...(usage[kind][name] ?? []), ...viaTokens.map((ref) => ref.label)];
      return users.length ? [`${KIND_LABEL[kind]} "${name}" is used by ${listSome(users)}`] : [];
    });
    if (blocked.length) throw new Error(`Cannot delete style tokens: ${listSome(blocked, "; ")}. Unbind them first.`);
  }
  if (Object.keys(style).length) doc.style = style;
  else delete doc.style;
}
