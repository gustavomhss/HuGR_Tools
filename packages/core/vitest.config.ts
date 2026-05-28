import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: {
    alias: {
      "@hugr-datadog/shared": path.resolve(__dirname, "../shared/src/index.ts"),
      "@hugr/kernel/tool": path.resolve(__dirname, "../kernel/src/tool/index.ts"),
      "@hugr/kernel/mcp": path.resolve(__dirname, "../kernel/src/mcp/index.ts"),
      "@hugr/kernel/identity": path.resolve(__dirname, "../kernel/src/identity/index.ts"),
      "@hugr/kernel/formatter": path.resolve(__dirname, "../kernel/src/formatter/index.ts"),
      "@hugr/kernel": path.resolve(__dirname, "../kernel/src/index.ts"),
    },
  },
  test: {
    globals: true,
    environment: "node",
    include: ["test/tools/**/*.test.ts", "test/integration/toolEdgeCases.test.ts"],
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      exclude: ["src/index.ts"],
      thresholds: {
        lines: 90,
        functions: 90,
        branches: 85,
        statements: 90,
      },
    },
  },
});
