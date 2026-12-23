import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { otherRunners, runSteps, STEPS } from "../../scripts/verify.mjs";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "verify-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const marker = (name: string) => join(dir, name);
/** A step that records that it ran, then exits with `code`. */
function step(name: string, code = 0) {
  const path = JSON.stringify(marker(name)).replaceAll('"', "'").replaceAll("\\\\", "/");
  return {
    name,
    command: `node -e "require('fs').writeFileSync(${path},'');process.exit(${code})"`,
  };
}
const silent = () => {};

describe("verify", () => {
  it("runs typecheck, lint, Vitest, Playwright and the performance budget in order", () => {
    expect(STEPS.map((s) => s.command)).toEqual([
      "npx tsc --noEmit",
      "npm run lint",
      "npx vitest run",
      "npx playwright test",
      "npm run test:perf",
    ]);
  });

  it("has every step in the CI workflow, and every group of the e2e tests", () => {
    const ci = readFileSync(new URL("../../.github/workflows/ci.yml", import.meta.url), "utf8");
    const runs = [...ci.matchAll(/run: (.+)/g)].map(([, command]) => command.trim());
    for (const { command } of STEPS) {
      expect(runs.some((run) => run === command || run.startsWith(`${command} --shard=`))).toBe(true);
    }
    // Playwright runs group n of the number of jobs: a gap would skip tests unseen.
    expect(runs).toContain(
      "npx playwright test --shard=${{ matrix.shard }}/${{ strategy.job-total }}",
    );
    const groups = /shard: \[([\d, ]+)\]/.exec(ci)?.[1].split(",").map(Number) ?? [];
    expect(groups.length).toBeGreaterThan(1);
    expect(groups).toEqual(groups.map((_, index) => index + 1));
  });

  it("exits 0 when every step passes", () => {
    expect(runSteps([step("a"), step("b")], silent)).toBe(0);
    expect(existsSync(marker("b"))).toBe(true);
  });

  it("stops at the first failure with a non-zero exit code", () => {
    const code = runSteps([step("a"), step("b", 3), step("c")], silent);

    expect(code).toBe(3);
    expect(existsSync(marker("b"))).toBe(true);
    expect(existsSync(marker("c"))).toBe(false);
  });

  it("still runs its steps when invoked through a linked folder", () => {
    const real = mkdtempSync(join(dir, "real "));
    const source = readFileSync(
      fileURLToPath(new URL("../../scripts/verify.mjs", import.meta.url)),
      "utf8",
    );
    // Swap the real checklist for one failing step so the test does not recurse.
    const stubbed = source.replace(
      /export const STEPS = \[[\s\S]*?\n\];/,
      'export const STEPS = [{ name: "boom", command: "exit 7" }];', // valid in both cmd.exe and sh
    );
    expect(stubbed).not.toBe(source);
    writeFileSync(join(real, "verify.mjs"), stubbed);
    const link = join(dir, "linked");
    symlinkSync(real, link, "junction"); // "junction" is ignored outside Windows

    const { status } = spawnSync(process.execPath, [join(link, "verify.mjs")], {
      env: { ...process.env, VERIFY_GUARD: "off" },
    });

    expect(status).toBe(7);
  });
});

describe("otherRunners", () => {
  const table = [
    { pid: 1, ppid: 0, cmd: "System" },
    { pid: 10, ppid: 1, cmd: "cmd.exe /c node scripts/verify.mjs" },
    { pid: 11, ppid: 10, cmd: "node scripts/verify.mjs" },
    { pid: 12, ppid: 11, cmd: "node vitest.mjs run" },
    { pid: 20, ppid: 1, cmd: "node scripts/verify.mjs" },
    { pid: 21, ppid: 1, cmd: "node node_modules/@playwright/test/cli.js playwright test e2e/x.spec.ts" },
    { pid: 22, ppid: 1, cmd: "node node_modules/next/dist/bin/next build" },
    { pid: 30, ppid: 1, cmd: "node some-editor.js" },
  ];

  it("ignores this process and its ancestors, and lists another runner", () => {
    expect(otherRunners(table, 12).map((p: { pid: number }) => p.pid)).toEqual([20, 21, 22]);
  });

  it("finds nothing when only this run is on the machine", () => {
    expect(otherRunners(table.filter((p) => ![20, 21, 22].includes(p.pid)), 12)).toEqual([]);
  });
});
