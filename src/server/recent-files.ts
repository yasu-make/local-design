import { lstatSync, readFileSync } from "node:fs";
import { writeFiles } from "../core/io.js";
import os from "node:os";
import path from "node:path";
import { DEFAULTS, TOOL_NAME } from "../constants.js";
import { resolveRealPath } from "../core/paths.js";
import { isDesignDocumentPath } from "./security.js";

export interface RecentFile {
  path: string;
  name: string;
}

function toRecentFile(filePath: string): RecentFile {
  return { path: filePath, name: path.basename(filePath) };
}

function configDir(): string {
  if (process.env.XDG_CONFIG_HOME) {
    return path.join(process.env.XDG_CONFIG_HOME, TOOL_NAME);
  }
  if (process.platform === "win32") {
    const base = process.env.APPDATA ?? path.join(os.homedir(), "AppData", "Roaming");
    return path.join(base, TOOL_NAME);
  }
  if (process.platform === "darwin") {
    return path.join(os.homedir(), "Library", "Application Support", TOOL_NAME);
  }
  return path.join(os.homedir(), ".config", TOOL_NAME);
}

export function defaultRecentPath(): string {
  return path.join(configDir(), "recent.json");
}

/** Real path of an existing .design.json regular file, or null. */
function existingDesignFile(item: string): string | null {
  try {
    const resolved = resolveRealPath(item);
    return isDesignDocumentPath(resolved) && lstatSync(resolved).isFile() ? resolved : null;
  } catch {
    return null;
  }
}

// All desktop windows share the recent list. Serialize each read/modify/write across stores.
let pending = Promise.resolve();

export class RecentFilesStore {
  constructor(
    private readonly filePath: string,
    private readonly limit = DEFAULTS.recentLimit,
  ) {}

  /** Stored entries that still exist, deduplicated by real path and capped at the limit. */
  private current(): string[] {
    const kept = new Set<string>();
    for (const item of this.read()) {
      const resolved = existingDesignFile(item);
      // Entries are recorded canonically. Do not follow a replacement symlink to a new file.
      if (resolved === item) kept.add(resolved);
      if (kept.size >= this.limit) break;
    }
    return [...kept];
  }

  list(): Promise<string[]> { return this.update(); }

  private update(filePath?: string): Promise<string[]> {
    const result = pending.then(async () => {
      const files = this.current();
      const file = filePath && existingDesignFile(filePath);
      const next = file ? [file, ...files.filter(item => item !== file)].slice(0, this.limit) : files;
      await writeFiles([{ path: this.filePath, data: JSON.stringify({ files: next }, null, 2) + "\n" }]);
      return next;
    });
    pending = result.then(() => undefined, () => undefined);
    return result;
  }

  async entries(): Promise<RecentFile[]> {
    return (await this.list()).map(toRecentFile);
  }

  async record(filePath: string): Promise<RecentFile[]> {
    return (await this.update(filePath)).map(toRecentFile);
  }

  includes(filePath: string): boolean {
    const resolved = existingDesignFile(filePath);
    return resolved !== null && this.current().includes(resolved);
  }

  private read(): string[] {
    try {
      const parsed = JSON.parse(readFileSync(this.filePath, "utf8")) as { files?: unknown };
      if (!Array.isArray(parsed.files)) return [];
      return parsed.files.filter((item): item is string => typeof item === "string" && Boolean(item.trim()));
    } catch {
      return [];
    }
  }
}
