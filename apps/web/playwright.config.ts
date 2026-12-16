import { defineConfig, devices } from "@playwright/test";

/**
 * Playwright E2E configuration (Phase 9, SPEC §6).
 * Runs against the externally managed local stack (web :3000, api :4000,
 * worker :4100, docker infra) — services are NOT auto-started here so the
 * suite also works against a dockerized deployment via E2E_BASE_URL.
 * Uses the system Google Chrome channel (the audit host is Ubuntu 20.04,
 * unsupported by bundled Chromium builds).
 */
export default defineConfig({
  testDir: "./e2e",
  timeout: 600_000,
  expect: { timeout: 20_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3000",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    {
      name: "chrome",
      use: { ...devices["Desktop Chrome"], channel: "chrome" },
    },
  ],
});
