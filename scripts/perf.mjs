// Runs the performance budget (E06 S57), on a quiet machine and one run at a time:
// first the server-side timing test (left out of a plain `npx vitest run`, which
// runs files in parallel), then the Playwright `perf` project (left out of a plain
// `npx playwright test`). Exits with the first failing exit code.
import { spawnSync } from "node:child_process";

const run = (command, env) =>
  spawnSync(command, {
    shell: true,
    stdio: "inherit",
    env: { ...process.env, ...env },
  }).status ?? 1;

process.exitCode =
  run("npx vitest run", { VITEST_TIMING: "1" }) ||
  run("npx playwright test --project=perf", { E2E_PERF: "1" });
