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

const RUNNER = /verify\.mjs|playwright[\\/\w.-]*\s+(test|show-report)|playwright-core|next(\.js)?\s+build|next[\\/]dist[\\/].*build/i;

/**
 * From a process table ([{ pid, ppid, cmd }]) returns the verify, Playwright and
 * `next build` processes that are not this one or one of its ancestors. Two runners
 * on one machine break each other (build lock, ports, test-results, timing budgets).
 */
export function otherRunners(table, selfPid = process.pid) {
  const parent = new Map(table.map((p) => [p.pid, p.ppid]));
  const mine = new Set();
  for (let pid = selfPid; pid && !mine.has(pid); pid = parent.get(pid)) mine.add(pid);
  return table.filter((p) => !mine.has(p.pid) && RUNNER.test(p.cmd ?? ""));
}

/** The machine's process table, or [] where it cannot be read (the guard then does nothing). */
function processTable() {
  const run =
    process.platform === "win32"
      ? spawnSync(
          "powershell",
          [
            "-NoProfile",
            "-Command",
            "Get-CimInstance Win32_Process | ForEach-Object { \"$($_.ProcessId)|$($_.ParentProcessId)|$($_.CommandLine)\" }",
          ],
          { encoding: "utf8" },
        )
      : spawnSync("ps", ["-eo", "pid=,ppid=,args="], { encoding: "utf8" });
  if (run.status !== 0 || !run.stdout) return [];
  return run.stdout
    .split(/\r?\n/)
    .map((line) => {
      const m =
        process.platform === "win32"
          ? line.match(/^(\d+)\|(\d*)\|(.*)$/)
          : line.match(/^\s*(\d+)\s+(\d+)\s+(.*)$/);
      return m ? { pid: Number(m[1]), ppid: Number(m[2]), cmd: m[3] } : null;
    })
    .filter(Boolean);
}

// Compare real paths: through a junction or symlink the two spellings differ, and
// skipping this block would report success without running anything.
const self = realpathSync(fileURLToPath(import.meta.url));
if (process.argv[1] && realpathSync(process.argv[1]) === self) {
  const others =
    process.env.VERIFY_GUARD === "off" ? [] : otherRunners(processTable());
  if (others.length > 0) {
    console.log("[verify] not started: another verify, Playwright or build process is running:");
    for (const p of others.slice(0, 5)) console.log(`  pid ${p.pid}: ${p.cmd.slice(0, 120)}`);
    console.log("Wait for it to finish (a second runner breaks both), or set VERIFY_GUARD=off.");
    process.exitCode = 1;
  } else {
    process.exitCode = runSteps(STEPS);
  }
}
