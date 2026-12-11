import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runSteps, STEPS } from "../../scripts/verify.mjs";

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

    const { status } = spawnSync(process.execPath, [join(link, "verify.mjs")]);

    expect(status).toBe(7);
  });
});
