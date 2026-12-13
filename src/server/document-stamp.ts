import { createHash } from "node:crypto";
import type { DesignDocument } from "../core/types.js";

export function documentStamp(document: DesignDocument) {
  return createHash("sha256").update(JSON.stringify(document)).digest("hex");
}
