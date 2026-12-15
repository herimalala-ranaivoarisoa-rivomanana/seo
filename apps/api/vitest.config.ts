import { defineConfig } from "vitest/config";

/**
 * Integration suites hit real PostgreSQL/Redis — allow generous timeouts
 * under parallel CI load. Forks are capped at 4: each suite boots its own
 * Nest app + Prisma pools (base+tenant), and unbounded parallelism
 * (20 files) exhausts the local Postgres connection budget
 * (Prisma pool timeouts observed on small dev hosts).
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
