import { defineConfig } from "vitest/config";

/** Integration suites hit real PostgreSQL/Redis — allow generous timeouts under parallel CI load. */
export default defineConfig({
  test: {
    testTimeout: 60_000,
    hookTimeout: 120_000,
  },
});
