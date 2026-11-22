export function createId(prefix = "n"): string {
  return `${prefix}_${globalThis.crypto.randomUUID().slice(0, 8)}`;
}
