import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      "@iclawagent/shared": path.resolve(
        root,
        "packages/shared/src/index.ts",
      ),
      "@/": path.resolve(root, "apps/portal-web/src/"),
    },
  },
  test: {
    include: ["packages/*/src/__tests__/**/*.test.ts", "apps/*/src/**/__tests__/**/*.test.ts"],
    coverage: {
      provider: "v8",
      include: ["packages/*/src/**/*.ts"],
      exclude: [
        "packages/*/src/__tests__/**",
        "packages/*/src/index.ts",
        "**/dist/**",
      ],
      thresholds: {
        lines: 40,
        functions: 40,
        branches: 30,
        statements: 40,
      },
    },
  },
});
