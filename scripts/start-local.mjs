// Starts the app for use on this computer only (E11 S148): Docker, the database,
// its newest changes, then the app with its timed jobs. Other computers cannot
// reach it. Safe to run again: a running app is left alone.
import { spawnSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const ADDRESS = "http://localhost:3000";
export const COMMANDS = {
  dockerRuns: "docker info",
  startDocker: "docker desktop start",
  database: "npm run db:up",
  migrate: "npm run db:migrate",
  app: "npx next dev -H 127.0.0.1",
};

/** What answers at the app's address: "app", "other", or null for nothing. */
export async function whoAnswers(address = ADDRESS) {
  try {
    const answer = await fetch(`${address}/sign-in`, { signal: AbortSignal.timeout(20_000) });
    return (await answer.text()).includes("Open Task") ? "app" : "other";
  } catch (error) {
    // Too slow is still something that has the port; a refused connection is nothing.
    return error.name === "TimeoutError" ? "other" : null;
  }
}

/** Runs one command; its output is shown unless `quiet`. Returns the exit code. */
function runCommand(command, { quiet = false, env = {} } = {}) {
  const { status } = spawnSync(command, {
    shell: true,
    stdio: quiet ? "ignore" : "inherit",
    env: { ...process.env, ...env },
  });
  return status ?? 1; // null when it was stopped by a signal
}

/** Returns the exit code: 0 when the app runs already or was stopped normally. */
export async function startLocal({
  run = runCommand,
  answers = whoAnswers,
  secret = process.env.AUTH_SECRET,
  pollMs = process.env.JOBS_POLL_MS,
  log = console.log,
} = {}) {
  const found = await answers();
  if (found === "app") {
    log(`The app is already running. Open ${ADDRESS}`);
    return 0;
  }
  if (found === "other") {
    log("Another program uses port 3000. Close it, then run this again.");
    return 1;
  }
  if ((secret ?? "").length < 32) {
    log("AUTH_SECRET is missing in .env, so nobody could sign in. See .env.example.");
    return 1;
  }
  if (run(COMMANDS.dockerRuns, { quiet: true }) !== 0) {
    log("Starting Docker. This can take a minute.");
    if (run(COMMANDS.startDocker) !== 0) {
      log("Docker did not start. Open Docker Desktop yourself, wait until it says it runs, then run this again.");
      return 1;
    }
  }
  if (run(COMMANDS.database) !== 0) {
    log("The database did not start. The reason is above.");
    return 1;
  }
  if (run(COMMANDS.migrate) !== 0) {
    log("The database could not be brought up to date, so the app was not started. The reason is above.");
    return 1;
  }
  log(`\nOpen ${ADDRESS} when it says "Ready". Keep this window open; Ctrl+C stops the app.`);
  log("To sign in: ask for a link there, then run  npm run dev:link -- <your email>  in a second window.\n");
  return run(COMMANDS.app, { env: { JOBS_POLL_MS: pollMs || "60000" } });
}

// Compare real paths, as in verify.mjs: through a junction the two spellings differ.
const self = realpathSync(fileURLToPath(import.meta.url));
if (process.argv[1] && realpathSync(process.argv[1]) === self) {
  const root = fileURLToPath(new URL("..", import.meta.url));
  process.chdir(root);
  if (existsSync(".env")) process.loadEnvFile(".env");
  process.exitCode = await startLocal();
}
