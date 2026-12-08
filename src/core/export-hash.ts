import { createHash } from "node:crypto";
import { readIfExists } from "./io.js";

export function hashBytes(bytes: Buffer | string): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export async function previousFileHash(filePath: string): Promise<string | null> {
  const previous = await readIfExists(filePath);
  return previous && hashBytes(previous);
}

export async function unchangedSincePrevious(filePath: string, nextBytes: Buffer | string): Promise<boolean> {
  const previous = await previousFileHash(filePath);
  if (!previous) return false;
  return previous === hashBytes(nextBytes);
}
