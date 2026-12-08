import { defineConfig, devices } from "@playwright/test";
import { testDatabaseUrl } from "./tests/support/env.ts";
import { databaseUrl, randomDatabaseName } from "./tests/support/test-database.ts";

const port = Number(process.env.E2E_PORT ?? 3100);
const baseURL = `http://127.0.0.1:${port}`;

// Workers load this file again and inherit the variables, so the names stay
// the same for the whole run.
process.env.E2E_CONFIGURED_DATABASE_URL ??= testDatabaseUrl();
process.env.E2E_DATABASE_URL ??= databaseUrl(
  process.env.E2E_CONFIGURED_DATABASE_URL,
  randomDatabaseName("e2e"),
);

const chromium = devices["Desktop Chrome"];

export default defineConfig({
  testDir: "./e2e",
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: "list",
  globalTeardown: "./e2e/global-teardown.ts",
  use: { baseURL, trace: "retain-on-failure" },
  projects: [
    {
      name: "desktop",
      use: { ...chromium, viewport: { width: 1280, height: 800 } },
    },
    {
      name: "mobile",
      use: { ...chromium, viewport: { width: 390, height: 844 } },
    },
  ],
  webServer: {
    // Builds, creates and migrates the E2E database, then starts the server.
    command: `node e2e/start-server.ts ${port}`,
    url: baseURL,
    // Never test against whatever else happens to be listening on the port.
    reuseExistingServer: false,
    timeout: 180_000,
  },
});
