import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { defineConfig, devices } from "@playwright/test";

const port = Number(process.env.LOCAL_DESIGN_PORT ?? 4173);
const workspace = JSON.stringify(os.tmpdir());
// One config folder per run (recent files). Workers load this file again and inherit the env, so they reuse it.
const configHome = (process.env.LOCAL_DESIGN_E2E_CONFIG_HOME ??= mkdtempSync(path.join(os.tmpdir(), "local-design-e2e-config-")));

export default defineConfig({
  testDir: "e2e",
  globalTeardown: "./e2e/teardown.ts",
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI ? [["github"], ["list"]] : "list",
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    trace: "on-first-retry",
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 1,
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], deviceScaleFactor: 1 } }],
  webServer: {
    command: `npx tsx src/server/dev.ts --host 127.0.0.1 --port ${port} --no-open --workspace ${workspace}`,
    url: `http://127.0.0.1:${port}/`,
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
    env: { ...process.env, XDG_CONFIG_HOME: configHome },
  },
});
