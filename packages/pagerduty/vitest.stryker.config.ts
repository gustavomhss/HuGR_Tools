import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globals: false,
    environment: "node",
    include: ["src/tools/tl_*/handler.test.ts"],
    exclude: ["src/tools/__tests__/*"],
    testTimeout: 30_000,
  },
});
