// Playwright starts the web server before global setup, so the E2E database
// has to be created here.
import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { sweepBeforeRun } from "../tests/support/leftovers.ts";
import { createMigratedDatabase } from "../tests/support/test-database.ts";

const { E2E_DATABASE_URL: url, E2E_CONFIGURED_DATABASE_URL: configured } =
  process.env;
const port = process.argv[2];
if (!url || !configured || !port) {
  throw new Error("Run this through `npx playwright test`.");
}

const nextCli = createRequire(import.meta.url).resolve("next/dist/bin/next");
// Set here, over anything from .env, so that a clean checkout and CI need no
// configuration: links must point at this server, and the secret is throwaway.
const env = {
  ...process.env,
  DATABASE_URL: url,
  EMAIL_PROVIDER: "fake",
  WHATSAPP_PROVIDER: "fake",
  FILE_STORAGE: "local",
  FILE_STORAGE_DIR: process.env.E2E_FILE_STORAGE_DIR,
  AUTH_URL: `http://127.0.0.1:${port}`,
  AUTH_SECRET: randomBytes(32).toString("hex"),
  // Authorises POST /api/jobs/run; playwright.config.ts chose the value.
  CRON_SECRET: process.env.E2E_CRON_SECRET,
  // Lets e2e seed approval links with a token it knows; playwright.config.ts chose it.
  APPROVAL_LINK_SECRET: process.env.E2E_APPROVAL_LINK_SECRET,
  // The domain of forwarding addresses (E10 S80); e2e/email-capture.spec.ts checks it is used.
  INBOUND_EMAIL_DOMAIN: "in.e2e.example",
  // Inbound mail (E10 S81): the fake provider and a throwaway secret; e2e/helpers/inbound.ts sends it.
  INBOUND_PROVIDER: "fake",
  INBOUND_SECRET: "e2e-inbound-secret-0123456789abcdef",
  // The test clock: lets a request set "now" for the job runner (and registers
  // the e2e-only job handlers). Never set outside e2e; see src/server/jobs/test-clock.ts.
  E2E_TEST_CLOCK: "1",
};

// Here, not in playwright.config.ts: every worker loads that file again.
await sweepBeforeRun(configured);

// Build first so that a failed build leaves no database behind.
execFileSync(process.execPath, [nextCli, "build"], { env, stdio: "inherit" });
await createMigratedDatabase(url, configured);

spawn(
  process.execPath,
  [nextCli, "start", "--hostname", "127.0.0.1", "--port", port],
  { env, stdio: "inherit" },
).on("exit", (code) => process.exit(code ?? 1));
