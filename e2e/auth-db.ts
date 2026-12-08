// Direct access to the E2E database: seeding users and reading the outbox.
import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";
import pg from "pg";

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

/** A user with an active membership in a workspace of their own. */
export async function createUser(): Promise<TestUser> {
  const user = {
    userId: randomUUID(),
    email: newAddress(),
    name: "Priya Sharma",
  };
  const workspaceId = randomUUID();
  await query(
    "INSERT INTO workspaces (id, name, updated_at) VALUES ($1, 'E2E', now())",
    [workspaceId],
  );
  await query(
    "INSERT INTO users (id, email, name, updated_at) VALUES ($1, $2, $3, now())",
    [user.userId, user.email, user.name],
  );
  await query(
    `INSERT INTO memberships (id, workspace_id, user_id, role, updated_at)
     VALUES ($1, $2, $3, 'MEMBER', now())`,
    [randomUUID(), workspaceId, user.userId],
  );
  return user;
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

export const sessionCount = async (userId: string) =>
  (await query("SELECT 1 FROM sessions WHERE user_id = $1", [userId])).length;
