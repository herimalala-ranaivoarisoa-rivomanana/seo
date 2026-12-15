import { defineConfig } from "vitest/config";

/**
 * BullMQ suites round-trip real Redis jobs — allow generous timeouts.
 * Forks are capped at 4: suites share one Postgres/Redis with the API
 * suites, and unbounded parallelism exhausts connection pools on
 * small dev hosts (observed Prisma pool timeouts).
 */
export default defineConfig({
  test: {
    testTimeout: 60_000,
    hookTimeout: 120_000,
    poolOptions: {
      forks: {
        maxForks: 4,
      },
    },
  },
});
