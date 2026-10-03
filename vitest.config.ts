import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["packages/*/test/**/*.test.ts", "infra/*/test/**/*.test.ts", "apps/worker/test/**/*.test.ts", "apps/dashboard/test/**/*.test.ts", "scripts/**/*.test.ts"],
    environment: "node",
    testTimeout: 20_000,
    hookTimeout: 20_000,
    // Tests must never touch the real DB or spend tokens.
    env: { OE_TEST: "1" },
  },
});
