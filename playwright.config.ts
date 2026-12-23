import { defineConfig, devices } from "@playwright/test";
import { randomBytes } from "node:crypto";
import { connect } from "node:net";
import { availableParallelism, tmpdir } from "node:os";
import { join } from "node:path";
import { testDatabaseUrl } from "./tests/support/env.ts";
import {
  databaseUrl,
  randomDatabaseName,
  randomUploadFolderName,
} from "./tests/support/test-database.ts";

/** True when something already accepts connections on the port. */
const listening = (port: number) =>
  new Promise<boolean>((resolve) => {
    const socket = connect({ host: "127.0.0.1", port });
    socket.once("connect", () => (socket.destroy(), resolve(true)));
    socket.once("error", () => resolve(false));
  });

// An explicit E2E_PORT is used as given. Otherwise the first free port from
// 3100, so a server left running by someone else cannot stop the run. Workers
// load this file again and inherit the choice through the variable.
if (!process.env.E2E_PORT) {
  let candidate = 3100;
  while (await listening(candidate)) candidate += 1;
  process.env.E2E_PORT = String(candidate);
}
const port = Number(process.env.E2E_PORT);
const baseURL = `http://127.0.0.1:${port}`;

// Workers load this file again and inherit the variables, so the names stay
// the same for the whole run.
process.env.E2E_CONFIGURED_DATABASE_URL ??= testDatabaseUrl();
process.env.E2E_DATABASE_URL ??= databaseUrl(
  process.env.E2E_CONFIGURED_DATABASE_URL,
  randomDatabaseName("e2e"),
);

// Uploads of a run go to its own temporary directory, removed at the end.
process.env.E2E_FILE_STORAGE_DIR ??= join(tmpdir(), randomUploadFolderName());

// The job-runner route's bearer secret for this run; start-server.ts gives it to
// the server as CRON_SECRET and e2e/job-runner.spec.ts sends it.
process.env.E2E_CRON_SECRET ??= randomBytes(24).toString("hex");

// The approval-link secret for this run (at least 32 characters): the server
// hashes link tokens with it, so e2e/client-work-db.ts can seed a link whose
// token it knows (S44).
process.env.E2E_APPROVAL_LINK_SECRET ??= randomBytes(24).toString("hex");

const chromium = devices["Desktop Chrome"];

export default defineConfig({
  testDir: "./e2e",
  forbidOnly: !!process.env.CI,
  retries: 0,
  // On GitHub a failure is also shown on the page of the run.
  reporter: process.env.GITHUB_ACTIONS ? [["github"], ["list"]] : "list",
  globalTeardown: "./e2e/global-teardown.ts",
  use: { baseURL, trace: "retain-on-failure" },
  // The performance budget (S57) needs 5,000 seeded tasks and an idle machine, so
  // it is its own run: `npm run test:perf` sets E2E_PERF and only that project
  // exists then. A plain `npx playwright test` never sees it.
  projects: process.env.E2E_PERF
    ? [
        {
          name: "perf",
          testMatch: "perf/*.spec.ts",
          // One worker, no parallel specs: timings must not compete for the machine.
          fullyParallel: false,
          use: { ...chromium, viewport: { width: 1280, height: 800 } },
        },
      ]
    : [
        {
          name: "desktop",
          testIgnore: "perf/**",
          use: { ...chromium, viewport: { width: 1280, height: 800 } },
        },
        {
          name: "mobile",
          testIgnore: "perf/**",
          use: { ...chromium, viewport: { width: 390, height: 844 } },
        },
      ],
  // All workers share one `next start` process, which runs on one thread. At
  // the default (half the cores: 6 here) the workers' requests queue behind each
  // other there: an upload (session, reads, a transaction) that takes 0.1 s alone
  // took 3 to 5 s, and the specs that wait 5 s for it failed. With 4 they pass.
  // Not a stall of the upload itself (S129).
  workers: process.env.E2E_PERF
    ? 1
    : Math.min(4, Math.max(1, Math.floor(availableParallelism() / 2))),
  webServer: {
    // Builds, creates and migrates the E2E database, then starts the server.
    command: `node e2e/start-server.ts ${port}`,
    url: baseURL,
    // Never test against whatever else happens to be listening on the port.
    reuseExistingServer: false,
    timeout: 180_000,
  },
});
