import { lstatSync, realpathSync, statSync } from "node:fs";
import path from "node:path";

export class PathJailError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PathJailError";
  }
}

/**
 * Resolve a path to its real location. Existing symlinks are followed.
 * Missing paths use the realpath of the nearest existing ancestor so a
 * directory symlink cannot be used to escape a jail.
 */
export function resolveRealPath(filePath: string): string {
  const resolved = path.resolve(filePath);
  try {
    return realpathSync.native(resolved);
  } catch {
    const missing: string[] = [];
    let current = resolved;
    while (!lexicallyExists(current)) {
      const parent = path.dirname(current);
      if (parent === current) break;
      missing.unshift(path.basename(current));
      current = parent;
    }
    const realBase = lexicallyExists(current) ? realpathSync.native(current) : current;
    return path.resolve(realBase, ...missing);
  }
}

export function lexicallyExists(filePath: string): boolean {
  try {
    lstatSync(filePath);
    return true;
  } catch {
    return false;
  }
}

export function isDirectory(filePath: string): boolean {
  try {
    return statSync(filePath).isDirectory();
  } catch {
    return false;
  }
}

export function isPathInside(filePath: string, directory: string, allowEqual = false): boolean {
  const base = resolveRealPath(directory);
  const target = resolveRealPath(filePath);
  const relative = path.relative(base, target);
  if (relative === "") return allowEqual;
  return !relative.startsWith("..") && !path.isAbsolute(relative);
}

export function assertPathInside(filePath: string, directory: string, allowEqual = false): string {
  const target = resolveRealPath(filePath);
  if (!isPathInside(target, directory, allowEqual)) {
    throw new PathJailError(`Path is outside the allowed directory (${target})`);
  }
  return target;
}
