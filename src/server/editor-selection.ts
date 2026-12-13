import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { resolveRealPath } from "../core/paths.js";
import { defaultRecentPath } from "./recent-files.js";

const selection = z.object({
  frameId: z.string().min(1),
  ids: z.array(z.string()),
  unsaved: z.boolean(),
});
export const publication = z.object({
  session: z.string().uuid(),
  selection: selection.nullable(),
});

function directory(file: string, config = defaultRecentPath()) {
  const key = createHash("sha256").update(resolveRealPath(file)).digest("hex");
  return path.join(path.dirname(config), "selections", key);
}

// A separate lease per window. No document content or full paths are copied.
export function publishSelection(file: string, body: z.infer<typeof publication>, config?: string) {
  const dir = directory(file, config);
  const target = path.join(dir, body.session + ".json");
  if (!body.selection) return rmSync(target, { force: true });
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const temp = target + ".tmp";
  writeFileSync(temp, JSON.stringify({ ...body.selection, updatedAt: Date.now() }), { mode: 0o600 });
  renameSync(temp, target);
}

const lease = selection.extend({ updatedAt: z.number() });
export function editorSelections(file: string, config?: string) {
  const dir = directory(file, config);
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  return entries.flatMap(name => {
    if (!/^[a-f0-9-]{36}\.json$/i.test(name)) return [];
    try {
      const value = lease.parse(JSON.parse(readFileSync(path.join(dir, name), "utf8")));
      return Date.now() - value.updatedAt < 90000 ? [value] : [];
    } catch {
      return [];
    }
  }).sort((a, b) => b.updatedAt - a.updatedAt);
}
