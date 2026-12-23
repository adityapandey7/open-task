import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  // tsconfig keeps JSX for Next; tests need it compiled.
  oxc: { jsx: { runtime: "automatic" } },
  test: {
    // Over anything from .env: no test may send a real message (E11 S96).
    env: { EMAIL_PROVIDER: "fake", WHATSAPP_PROVIDER: "fake", INBOUND_PROVIDER: "fake" },
    // The server timing file (S57) measures wall-clock time, so it must not share
    // the machine with the rest of the suite. A plain run leaves it out; the perf
    // step (`npm run test:perf`, part of `npm run verify`) sets VITEST_TIMING and
    // runs only it, on its own.
    projects: process.env.VITEST_TIMING
      ? [
          {
            extends: true,
            test: {
              name: "timing",
              include: [
                "tests/integration/dashboard-perf.test.ts",
                "tests/integration/import-perf.test.ts",
              ],
              globalSetup: ["tests/integration/global-setup.ts"],
              setupFiles: ["tests/support/app-env.ts"],
              fileParallelism: false,
              testTimeout: 120_000,
              hookTimeout: 120_000,
            },
          },
        ]
      : [
          {
            extends: true,
            test: {
              name: "unit",
              include: ["tests/unit/**/*.test.{ts,tsx}"],
            },
          },
          {
            extends: true,
            test: {
              name: "integration",
              include: ["tests/integration/**/*.test.ts"],
              exclude: [
                "tests/integration/dashboard-perf.test.ts",
                "tests/integration/import-perf.test.ts",
              ],
              globalSetup: ["tests/integration/global-setup.ts"],
              setupFiles: ["tests/support/app-env.ts"],
              testTimeout: 60_000,
              hookTimeout: 60_000,
            },
          },
        ],
  },
});
