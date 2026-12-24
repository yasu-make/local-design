import { createHash } from "node:crypto";
import { loadDocumentFile, saveDocumentFile } from "../core/io.js";
import { documentStampSchema } from "../core/schema.js";
import { syncStyle } from "../core/style.js";
import type { DesignDocument } from "../core/types.js";

export function documentStamp(document: DesignDocument) {
  return createHash("sha256").update(JSON.stringify(document)).digest("hex");
}

export class StampConflict extends Error {
  constructor(readonly stamp: string) {
    super("File changed on disk.");
  }
}

// Include the comparison in the write queue, shared by windows in the same process.
const writes = new Map<string, Promise<void>>();

export async function saveIfCurrent(file: string, document: DesignDocument, baseStamp: unknown) {
  if (!documentStampSchema.safeParse(baseStamp).success) throw new Error("Invalid base stamp");
  const previous = writes.get(file) ?? Promise.resolve();
  const write = previous.catch(() => {}).then(async () => {
    const stamp = documentStamp(syncStyle(await loadDocumentFile(file)));
    if (stamp !== baseStamp) throw new StampConflict(stamp);
    await saveDocumentFile(file, document);
  });
  writes.set(file, write);
  try {
    await write;
  } finally {
    if (writes.get(file) === write) writes.delete(file);
  }
}
