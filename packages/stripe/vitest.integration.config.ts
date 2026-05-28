import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globals: false,
    environment: "node",
    include: ["src/tools/__tests__/*.test.ts"],
    testTimeout: 120_000,
  },
});
