// Removes what killed test runs left behind (E00 S99): the databases made by
// test-database.ts and the upload folders of the e2e run. Only exact generated
// names, only old ones, and nothing in use; whatever is in doubt stays.
import { lstat, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { assertDisposableDatabase, assertLocalServer } from "./database-guard.ts";
import { CREATED_COMMENT, databaseUrl } from "./test-database.ts";

/** Far longer than a run lasts, so that one in another worktree is never hit. */
export const SAFE_AGE_MS = 24 * 60 * 60 * 1000;

/** The longest the sweep may hold up a run. The rest waits for the next run. */
export const SWEEP_TIME_LIMIT_MS = 10_000;

/** Exactly what randomDatabaseName makes. */
export const DATABASE_NAME = /^opentask_(test|e2e)_[0-9a-f]{12}$/;

/** Exactly what randomUploadFolderName makes. */
export const UPLOAD_FOLDER_NAME = /^opentask-e2e-files-[0-9a-f]{12}$/;

export type Leftover = {
  kind: "database" | "upload folder";
  name: string;
  /** null: unknown. */
  ageMs: number | null;
  /** Only "old" ones are removed. */
  status: "old" | "too young" | "in use" | "age unknown" | "removed" | "failed";
  /** Why it failed. */
  reason?: string;
};

export type SweepOptions = {
  /** Without it the sweep only lists. */
  drop?: boolean;
  /** Tests narrow this to the databases they made themselves. */
  databases?: RegExp;
  /** Where the upload folders are. */
  directory?: string;
  minAgeMs?: number;
  timeLimitMs?: number;
};

type Sweep = Required<SweepOptions> & { deadline: number };

function judge(ageMs: number | null, minAgeMs: number, inUse = false) {
  if (ageMs === null) return "age unknown";
  // Written so that NaN counts as young.
  if (!(ageMs >= minAgeMs)) return "too young";
  return inUse ? "in use" : "old";
}

/** The first line of what went wrong. */
function reasonOf(error: unknown): string {
  // A refused connection to "localhost" has a code but no message.
  const { message, code } = error as { message?: string; code?: string };
  return (message || code || String(error)).split("\n")[0];
}

async function remove(item: Leftover, action: () => Promise<unknown>) {
  try {
    await action();
    item.status = "removed";
  } catch (error) {
    item.status = "failed";
    item.reason = reasonOf(error);
  }
}

async function findDatabases(client: pg.Client, sweep: Sweep): Promise<Leftover[]> {
  const { rows } = await client.query<{
    oid: string;
    name: string;
    comment: string | null;
    now: number;
    inUse: boolean;
  }>(`
    SELECT d.oid::text AS oid, d.datname::text AS name,
      shobj_description(d.oid, 'pg_database') AS comment,
      extract(epoch FROM now())::float8 * 1000 AS now,
      EXISTS (SELECT 1 FROM pg_stat_activity a WHERE a.datid = d.oid) AS "inUse"
    FROM pg_database d WHERE NOT d.datistemplate ORDER BY d.datname`);
  const matching = rows.filter((row) => sweep.databases.test(row.name));

  // No comment: made before S99, or by a run killed right after CREATE DATABASE.
  // The time of PG_VERSION is then the creation time. Reading it needs a
  // superuser; without that the age stays unknown.
  const files = await client
    .query<{ oid: string; time: number | null }>(
      `SELECT oid, extract(epoch FROM
          (pg_stat_file('base/' || oid || '/PG_VERSION', true)).modification
        )::float8 * 1000 AS time
      FROM unnest($1::text[]) AS oid`,
      [matching.filter((row) => row.comment === null).map((row) => row.oid)],
    )
    .then((result) => result.rows, () => []);
  const fileTimes = new Map(files.map((file) => [file.oid, file.time]));

  return matching.map(({ oid, name, comment, now, inUse }) => {
    // Somebody else's comment gives no age, so that database stays.
    const recorded = comment?.match(CREATED_COMMENT)?.[1];
    const created = recorded ? Date.parse(recorded) : (fileTimes.get(oid) ?? null);
    const ageMs = created === null ? null : now - created;
    const status = judge(ageMs, sweep.minAgeMs, inUse);
    return { kind: "database", name, ageMs, status };
  });
}

async function sweepDatabases(configuredUrl: string, sweep: Sweep) {
  const client = new pg.Client({
    connectionString: databaseUrl(configuredUrl, "postgres"),
    connectionTimeoutMillis: Math.min(3_000, sweep.timeLimitMs),
    statement_timeout: sweep.timeLimitMs,
  });
  // Without a listener, a connection lost between two queries ends the test run.
  client.on("error", () => {});
  await client.connect();
  // end() cuts the connection when a query is still running.
  const timer = setTimeout(() => void client.end(), sweep.deadline - Date.now());
  try {
    const found = await findDatabases(client, sweep);
    for (const item of found) {
      if (!sweep.drop || item.status !== "old" || Date.now() >= sweep.deadline) continue;
      const url = databaseUrl(configuredUrl, item.name);
      // Never WITH (FORCE): if a connection was opened meanwhile, this must fail.
      // IF EXISTS: another run's sweep may have been faster.
      await remove(item, async () =>
        client.query(
          `DROP DATABASE IF EXISTS "${assertDisposableDatabase(url, configuredUrl)}"`,
        ),
      );
    }
    return found;
  } finally {
    clearTimeout(timer);
    await client.end();
  }
}

async function sweepUploadFolders(sweep: Sweep): Promise<Leftover[]> {
  const found: Leftover[] = [];
  for (const name of (await readdir(sweep.directory)).sort()) {
    if (!UPLOAD_FOLDER_NAME.test(name)) continue;
    const path = join(sweep.directory, name);
    // lstat does not follow a link, so a link is not a directory here.
    const stats = await lstat(path).catch(() => null);
    if (!stats?.isDirectory()) continue;
    // Uploads lie directly in the folder, so this is the time of the last one.
    const ageMs = Date.now() - stats.mtimeMs;
    const item: Leftover = {
      kind: "upload folder",
      name,
      ageMs,
      status: judge(ageMs, sweep.minAgeMs),
    };
    found.push(item);
    if (!sweep.drop || item.status !== "old" || Date.now() >= sweep.deadline) continue;
    // rm removes a link inside the folder, never what it points at.
    await remove(item, () => rm(path, { recursive: true, force: true }));
  }
  return found;
}

/** Lists the leftovers of earlier runs and, with `drop`, removes the old ones. */
export async function sweepLeftovers(
  configuredUrl: string,
  options: SweepOptions = {},
): Promise<Leftover[]> {
  assertLocalServer(configuredUrl);
  const timeLimitMs = options.timeLimitMs ?? SWEEP_TIME_LIMIT_MS;
  const sweep: Sweep = {
    drop: options.drop ?? false,
    databases: options.databases ?? DATABASE_NAME,
    directory: options.directory ?? tmpdir(),
    minAgeMs: options.minAgeMs ?? SAFE_AGE_MS,
    timeLimitMs,
    deadline: Date.now() + timeLimitMs,
  };
  return [
    ...(await sweepDatabases(configuredUrl, sweep)),
    ...(await sweepUploadFolders(sweep)),
  ];
}

/**
 * Removes old leftovers at the start of a test run. Never throws: a problem is
 * one warning line. TEST_DB_SWEEP=off switches it off, as does any other value
 * than "on".
 */
export async function sweepBeforeRun(
  configuredUrl: string,
  options: Omit<SweepOptions, "drop"> = {},
): Promise<void> {
  if ((process.env.TEST_DB_SWEEP || "on") !== "on") return;
  try {
    const found = await sweepLeftovers(configuredUrl, { ...options, drop: true });
    const removed = found.filter((item) => item.status === "removed");
    const failed = found.filter((item) => item.status === "failed");
    if (removed.length > 0) {
      console.log(`[test sweep] removed from earlier runs: ${removed.length}`);
    }
    if (failed.length > 0) {
      const [{ name, reason }] = failed;
      console.warn(`[test sweep] ${failed.length} not removed, first ${name}: ${reason}`);
    }
  } catch (error) {
    console.warn(`[test sweep] skipped: ${reasonOf(error)}`);
  }
}
