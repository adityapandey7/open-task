// Asks the app to run its due jobs, once a minute (E11 S94). The app does the
// work and keeps the state, so a missed or doubled call does no harm.
const EVERY_MS = 60_000;
/** Longer than a normal run, so that a stuck call does not stop the next ones for good. */
const LIMIT_MS = 5 * 60_000;

const { JOBS_URL, CRON_SECRET } = process.env;
if (!JOBS_URL || !CRON_SECRET) {
  console.error("JOBS_URL and CRON_SECRET must be set.");
  process.exit(1);
}

for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, () => process.exit(0));

async function runOnce() {
  try {
    const response = await fetch(JOBS_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${CRON_SECRET}` },
      signal: AbortSignal.timeout(LIMIT_MS),
    });
    if (!response.ok) throw new Error(`the app answered ${response.status}`);
    const { retried, failed } = await response.json();
    // Quiet while all is well: a line a minute would hide the ones that matter.
    if (retried || failed) console.warn(`Jobs: ${retried} will be retried, ${failed} failed.`);
  } catch (error) {
    console.error(`Jobs were not run: ${error.message}`);
  }
}

console.log("Running jobs once a minute.");
for (;;) {
  const started = Date.now();
  await runOnce();
  const rest = EVERY_MS - (Date.now() - started);
  if (rest > 0) await new Promise((resolve) => setTimeout(resolve, rest));
}
