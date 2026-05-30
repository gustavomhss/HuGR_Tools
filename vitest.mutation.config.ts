import { defineConfig } from "vitest/config";

/**
 * Vitest config used exclusively by Stryker mutation testing.
 * Covers both kernel and shared test suites.
 */
export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    include: [
      "packages/kernel/test/**/*.test.ts",
      "packages/shared/test/**/*.test.ts",
    ],
    pool: "forks",
    poolOptions: {
      forks: {
        singleFork: false,
      },
    },
  },
});
