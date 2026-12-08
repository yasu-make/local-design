import { rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

/** Removes the per-run config folder that playwright.config.ts made. */
export default async function teardown(): Promise<void> {
  const configHome = process.env.LOCAL_DESIGN_E2E_CONFIG_HOME;
  if (!configHome) return;
  // Only a folder this config could have made, never one set from outside.
  if (path.dirname(configHome) !== os.tmpdir() || !path.basename(configHome).startsWith("local-design-e2e-config-")) return;
  await rm(configHome, { recursive: true, force: true });
}
