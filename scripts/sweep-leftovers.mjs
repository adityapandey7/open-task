// Lists the test databases and e2e upload folders that killed runs left behind
// (E00 S99): `npm run test:sweep`. Only `npm run test:sweep -- --drop` removes the
// old ones.
import { testDatabaseUrl } from "../tests/support/env.ts";
import { SAFE_AGE_MS, sweepLeftovers } from "../tests/support/leftovers.ts";

const HOUR = 60 * 60 * 1000;

async function main(args) {
  if (args.some((arg) => arg !== "--drop")) {
    throw new Error("Usage: npm run test:sweep [-- --drop]");
  }
  const drop = args.includes("--drop");
  const found = await sweepLeftovers(testDatabaseUrl(), { drop, timeLimitMs: 120_000 });
  for (const { kind, name, ageMs, status, reason } of found) {
    const age = ageMs === null ? "?" : (ageMs / HOUR).toFixed(1);
    console.log(
      `${status.padEnd(11)} ${age.padStart(7)} h  ${kind} ${name}${reason ? `: ${reason}` : ""}`,
    );
  }
  const count = (status) => found.filter((item) => item.status === status).length;
  if (drop) {
    console.log(`Removed ${count("removed")}, failed ${count("failed")}, not reached ${count("old")}.`);
    if (count("failed") + count("old") > 0) process.exitCode = 1;
  } else {
    console.log(
      `Dry run: nothing removed. ${count("old")} of ${found.length} are unused and over ${SAFE_AGE_MS / HOUR} hours old; "npm run test:sweep -- --drop" removes them.`,
    );
  }
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  console.error(error.message || error);
  process.exitCode = 1;
}
