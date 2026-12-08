import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { assertDisposableDatabase } from "./database-guard.ts";

const projectRoot = fileURLToPath(new URL("../..", import.meta.url));
const prismaCli = createRequire(import.meta.url).resolve("prisma/build/index.js");

export function randomDatabaseName(kind: "test" | "e2e"): string {
  return `opentask_${kind}_${randomBytes(6).toString("hex")}`;
}

export function databaseUrl(configuredUrl: string, name: string): string {
  const url = new URL(configuredUrl);
  url.pathname = `/${name}`;
  return url.toString();
}

/** Runs one statement on the server's `postgres` maintenance database. */
async function runOnServer(configuredUrl: string, sql: string): Promise<void> {
  const client = new pg.Client({
    connectionString: databaseUrl(configuredUrl, "postgres"),
    connectionTimeoutMillis: 10_000,
  });
  try {
    await client.connect();
  } catch (cause) {
    throw new Error(
      "Cannot connect to Postgres. Is it running? Try `npm run db:up`.",
      { cause },
    );
  }
  try {
    await client.query(sql);
  } finally {
    await client.end();
  }
}

export async function createDatabase(
  targetUrl: string,
  configuredUrl: string,
): Promise<void> {
  const name = assertDisposableDatabase(targetUrl, configuredUrl);
  // Safe to interpolate: the guard only allows [a-z0-9_].
  await runOnServer(configuredUrl, `CREATE DATABASE "${name}"`);
}

export async function dropDatabase(
  targetUrl: string,
  configuredUrl: string,
): Promise<void> {
  const name = assertDisposableDatabase(targetUrl, configuredUrl);
  await runOnServer(configuredUrl, `DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
}

export function migrate(targetUrl: string): void {
  execFileSync(process.execPath, [prismaCli, "migrate", "deploy"], {
    cwd: projectRoot,
    env: { ...process.env, DATABASE_URL: targetUrl },
    stdio: "pipe",
  });
}

/** Creates a migrated database; drops it again if the migration fails. */
export async function createMigratedDatabase(
  targetUrl: string,
  configuredUrl: string,
): Promise<void> {
  await createDatabase(targetUrl, configuredUrl);
  try {
    migrate(targetUrl);
  } catch (error) {
    await dropDatabase(targetUrl, configuredUrl);
    throw error;
  }
}
