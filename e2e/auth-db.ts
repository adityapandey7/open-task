// Direct access to the E2E database: seeding users and reading the outbox.
import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";
import pg from "pg";
import { PRIVACY_NOTICE_VERSION } from "../src/lib/privacy-notice.ts";

export async function query<Row extends pg.QueryResultRow>(
  sql: string,
  values: unknown[] = [],
): Promise<Row[]> {
  const client = new pg.Client({
    connectionString: process.env.E2E_DATABASE_URL,
  });
  await client.connect();
  try {
    return (await client.query<Row>(sql, values)).rows;
  } finally {
    await client.end();
  }
}

export interface TestUser {
  userId: string;
  email: string;
  name: string;
}

export const newAddress = () => `priya-${randomUUID().slice(0, 8)}@brightlane.in`;

/**
 * Records that a user accepted the privacy notice, so that signing in as them
 * lands on the page under test and not on the notice (E11 S92). Every user an
 * e2e seed makes goes through here; a test about the notice itself passes
 * `accept: false` to createUser.
 */
export async function acceptNotice(
  userId: string,
  { version = PRIVACY_NOTICE_VERSION, at = new Date() } = {},
): Promise<void> {
  await query(
    `INSERT INTO consent_records (id, user_id, kind, action, version, recorded_at)
     VALUES ($1, $2, 'PRIVACY_NOTICE', 'ACCEPTED', $3, $4)`,
    [randomUUID(), userId, version, at],
  );
}

/**
 * A user row, with the notice accepted. The one way e2e seeds insert a user
 * directly; a membership is added by the caller.
 */
export async function insertUser(
  user: { userId: string; email: string; name: string | null },
  { accept = true } = {},
): Promise<void> {
  await query(
    "INSERT INTO users (id, email, name, updated_at) VALUES ($1, $2, $3, now())",
    [user.userId, user.email, user.name],
  );
  if (accept) await acceptNotice(user.userId);
}

/** A user with an active membership in a workspace of their own. */
export async function createUser({
  role = "MEMBER",
  name = "Priya Sharma",
  email = newAddress(),
  workspaceName = "E2E",
  /** False for a user who has not yet seen the privacy notice. */
  accept = true,
} = {}): Promise<TestUser> {
  const user = { userId: randomUUID(), email, name };
  const workspaceId = randomUUID();
  await query(
    "INSERT INTO workspaces (id, name, updated_at) VALUES ($1, $2, now())",
    [workspaceId, workspaceName],
  );
  await insertUser(user, { accept });
  await query(
    `INSERT INTO memberships (id, workspace_id, user_id, role, client_id, updated_at)
     VALUES ($1, $2, $3, $4, $5, now())`,
    [
      randomUUID(),
      workspaceId,
      user.userId,
      role,
      await companyFor(workspaceId, role),
    ],
  );
  return user;
}

/**
 * The company a membership of `role` must name (the database refuses a client
 * user without one), none for anyone else. A company the workspace already has
 * is used, so that its lists of clients are not changed.
 */
export async function companyFor(
  workspaceId: string,
  role: string,
): Promise<string | null> {
  if (role !== "CLIENT") return null;
  const [existing] = await query<{ id: string }>(
    "SELECT id FROM client_companies WHERE workspace_id = $1 ORDER BY created_at LIMIT 1",
    [workspaceId],
  );
  if (existing) return existing.id;
  const id = randomUUID();
  await query(
    `INSERT INTO client_companies (id, workspace_id, name, updated_at)
     VALUES ($1, $2, $3, now())`,
    [id, workspaceId, `Client ${id.slice(0, 8)}`],
  );
  return id;
}

export async function emailCount(to: string): Promise<number> {
  const rows = await query(`SELECT 1 FROM outbound_emails WHERE "to" = $1`, [
    to,
  ]);
  return rows.length;
}

/** The newest link in the fake provider's outbox, once it has arrived. */
export async function readLink(to: string, atLeast = 1): Promise<string> {
  // The email is written after the response, so wait for it.
  await expect.poll(() => emailCount(to)).toBeGreaterThanOrEqual(atLeast);
  const [row] = await query<{ body: string }>(
    `SELECT body FROM outbound_emails WHERE "to" = $1
     ORDER BY created_at DESC LIMIT 1`,
    [to],
  );
  return row.body.match(/https?:\/\/\S+/)![0];
}

/** A session made directly, as the cookie to give a browser. */
export async function createSession(userId: string, baseURL: string) {
  const value = randomUUID();
  await query(
    `INSERT INTO sessions (id, session_token, user_id, expires)
     VALUES ($1, $2, $3, now() + interval '1 day')`,
    [randomUUID(), value, userId],
  );
  return { name: "authjs.session-token", value, url: baseURL };
}

export const sessionCount = async (userId: string) =>
  (await query("SELECT 1 FROM sessions WHERE user_id = $1", [userId])).length;
