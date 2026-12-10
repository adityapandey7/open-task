import { randomUUID } from "node:crypto";
import type { createDbClient } from "../../src/server/db.ts";

type Db = ReturnType<typeof createDbClient>;

/**
 * The company a membership of `role` must name (the database refuses a client
 * user without one), none for anyone else. A company the workspace already has
 * is used, so that a test's lists of clients are not changed; otherwise one is
 * made.
 */
export async function companyFor(
  db: Db,
  workspaceId: string,
  role: string,
): Promise<string | null> {
  if (role !== "CLIENT") return null;
  const existing = await db.clientCompany.findFirst({
    where: { workspaceId },
    orderBy: { createdAt: "asc" },
    select: { id: true },
  });
  if (existing) return existing.id;
  const { id } = await db.clientCompany.create({
    data: { workspaceId, name: `Client ${randomUUID()}` },
  });
  return id;
}
