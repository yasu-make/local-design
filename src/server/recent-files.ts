import { lstatSync, readFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DEFAULTS, FILE_EXTENSION, TOOL_NAME } from "../constants.js";
import { resolveRealPath } from "../core/paths.js";

export interface RecentFile {
  path: string;
  name: string;
}

function toRecentFile(filePath: string): RecentFile {
  return { path: filePath, name: path.basename(filePath) };
}

function isDesignFile(filePath: string): boolean {
  return filePath.endsWith(FILE_EXTENSION);
}

export function defaultConfigDir(): string {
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
  return path.join(defaultConfigDir(), "recent.json");
}

export class RecentFilesStore {
  constructor(
    private readonly filePath: string,
    private readonly limit = DEFAULTS.recentLimit,
  ) {}

  async list(): Promise<string[]> {
    const kept: string[] = [];
    const seen = new Set<string>();
    for (const item of await this.read()) {
      if (!isDesignFile(item)) continue;
      let resolved: string;
      try {
        resolved = resolveRealPath(item);
        if (!lstatSync(resolved).isFile()) continue;
      } catch {
        continue;
      }
      if (seen.has(resolved)) continue;
      seen.add(resolved);
      kept.push(resolved);
      if (kept.length >= this.limit) break;
    }
    await this.write(kept);
    return kept;
  }

  async entries(): Promise<RecentFile[]> {
    return (await this.list()).map(toRecentFile);
  }

  async record(filePath: string): Promise<RecentFile[]> {
    const resolved = resolveRealPath(filePath);
    if (!isDesignFile(resolved)) {
      return this.entries();
    }
    const current = await this.list();
    if (current[0] === resolved) return current.map(toRecentFile);
    const next = [resolved, ...current.filter((item) => item !== resolved)].slice(0, this.limit);
    await this.write(next);
    return next.map(toRecentFile);
  }

  includes(filePath: string): boolean {
    if (typeof filePath !== "string" || !filePath.trim()) return false;
    let resolved: string;
    try {
      resolved = resolveRealPath(filePath);
    } catch {
      return false;
    }
    if (!isDesignFile(resolved)) return false;
    try {
      if (!lstatSync(resolved).isFile()) return false;
    } catch {
      return false;
    }
    return this.readSync().some((item) => {
      try {
        return resolveRealPath(item) === resolved;
      } catch {
        return false;
      }
    });
  }

  private readSync(): string[] {
    try {
      const parsed = JSON.parse(readFileSync(this.filePath, "utf8")) as { files?: unknown };
      return parseFiles(parsed);
    } catch {
      return [];
    }
  }

  private async read(): Promise<string[]> {
    let raw: string;
    try {
      raw = await readFile(this.filePath, "utf8");
    } catch (error) {
      const err = error as NodeJS.ErrnoException;
      if (err.code === "ENOENT") return [];
      throw error;
    }
    try {
      return parseFiles(JSON.parse(raw) as { files?: unknown });
    } catch {
      return [];
    }
  }

  private async write(files: string[]): Promise<void> {
    await mkdir(path.dirname(this.filePath), { recursive: true });
    await writeFile(this.filePath, `${JSON.stringify({ files }, null, 2)}\n`, "utf8");
  }
}

function parseFiles(parsed: { files?: unknown }): string[] {
  if (!Array.isArray(parsed.files)) return [];
  return parsed.files.filter((item): item is string => typeof item === "string" && Boolean(item.trim()));
}
