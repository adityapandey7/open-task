// Runs the verify checklist in order and stops at the first failure.
import { spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const STEPS = [
  { name: "typecheck", command: "npx tsc --noEmit" },
  { name: "lint", command: "npm run lint" },
  { name: "unit and integration tests", command: "npx vitest run" },
  { name: "e2e tests", command: "npx playwright test" },
  // Its own step, after the e2e run: it seeds 5,000 tasks and needs a quiet machine.
  { name: "performance budget", command: "npm run test:perf" },
];

/** Returns 0 when every step passes, else the first failing step's exit code. */
export function runSteps(steps, log = console.log) {
  for (const { name, command } of steps) {
    log(`\n[verify] ${name}: ${command}`);
    const { status } = spawnSync(command, { shell: true, stdio: "inherit" });
    if (status !== 0) {
      const code = status ?? 1; // null when the step was killed by a signal
      log(`\n[verify] FAILED at ${name} (exit ${code})`);
      return code;
    }
  }
  log("\n[verify] all steps passed");
  return 0;
}

// Compare real paths: through a junction or symlink the two spellings differ, and
// skipping this block would report success without running anything.
const self = realpathSync(fileURLToPath(import.meta.url));
if (process.argv[1] && realpathSync(process.argv[1]) === self) {
  process.exitCode = runSteps(STEPS);
}
