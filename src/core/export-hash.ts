import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

export function hashBytes(bytes: Buffer | string): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export async function previousFileHash(filePath: string): Promise<string | null> {
  try {
    const previous = await readFile(filePath);
    return hashBytes(previous);
  } catch (error) {
    const err = error as NodeJS.ErrnoException;
    if (err.code === "ENOENT") return null;
    throw error;
  }
}

export async function unchangedSincePrevious(filePath: string, nextBytes: Buffer | string): Promise<boolean> {
  const previous = await previousFileHash(filePath);
  if (!previous) return false;
  return previous === hashBytes(nextBytes);
}
