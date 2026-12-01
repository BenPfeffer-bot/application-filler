import { defineConfig } from "vitest/config";

export default defineConfig({
  define: { __AF_TEST__: "true", __AF_BENCH__: "false" },
  test: { include: ["tests/**/*.test.ts"], environment: "jsdom" },
});
