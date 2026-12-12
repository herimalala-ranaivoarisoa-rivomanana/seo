import { defineConfig } from "vitest/config";

/** BullMQ suites round-trip real Redis jobs — allow generous timeouts. */
export default defineConfig({
  test: {
    testTimeout: 60_000,
    hookTimeout: 120_000,
  },
});
