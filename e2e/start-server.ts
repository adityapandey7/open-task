// Playwright starts the web server before global setup, so the E2E database
// has to be created here.
import { execFileSync, spawn } from "node:child_process";
import { createRequire } from "node:module";
import { createMigratedDatabase } from "../tests/support/test-database.ts";

const { E2E_DATABASE_URL: url, E2E_CONFIGURED_DATABASE_URL: configured } =
  process.env;
const port = process.argv[2];
if (!url || !configured || !port) {
  throw new Error("Run this through `npx playwright test`.");
}

const nextCli = createRequire(import.meta.url).resolve("next/dist/bin/next");
const env = { ...process.env, DATABASE_URL: url };

// Build first so that a failed build leaves no database behind.
execFileSync(process.execPath, [nextCli, "build"], { env, stdio: "inherit" });
await createMigratedDatabase(url, configured);

spawn(
  process.execPath,
  [nextCli, "start", "--hostname", "127.0.0.1", "--port", port],
  { env, stdio: "inherit" },
).on("exit", (code) => process.exit(code ?? 1));
