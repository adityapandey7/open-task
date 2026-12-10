// S29: previewQuickAdd offers the parser only the clients the actor may create
// tasks for, never another workspace's, and refuses roles without quick add.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { forWorkspace } from "../../src/server/data";
import { createDbClient } from "../../src/server/db";
import type { WorkActor } from "../../src/server/work/actor";
import { previewQuickAdd } from "../../src/server/work/quick-add";
import { workspaceStatuses } from "../../src/server/work/statuses";
import { companyFor } from "../support/client-user";
import { seedTwoWorkspaces } from "../support/isolation";
import {
  createMigratedDatabase,
  databaseUrl,
  dropDatabase,
  randomDatabaseName,
} from "../support/test-database";

const configured = inject("configuredDatabaseUrl");
const url = databaseUrl(configured, randomDatabaseName("test"));
const db = createDbClient(url);
beforeAll(() => createMigratedDatabase(url, configured));
afterAll(async () => {
  await db.$disconnect();
  await dropDatabase(url, configured);
});

// Wed 9 Dec 2026, 13:30 in Asia/Kolkata.
const NOW = new Date("2026-12-09T08:00:00Z");

async function person(
  workspaceId: string,
  role: WorkActor["role"],
  name: string,
): Promise<WorkActor> {
  const user = await db.user.create({
    data: { email: `${randomUUID()}@example.test`, name },
  });
  const { id } = await db.membership.create({
    data: {
      workspaceId,
      userId: user.id,
      role,
      clientId: await companyFor(db, workspaceId, role),
    },
  });
  return { workspaceId, membershipId: id, role };
}

async function world() {
  const seeded = await seedTwoWorkspaces(db);
  const build = async (s: { workspaceId: string; membershipId: string }) => {
    const admin: WorkActor = { ...s, role: "ADMIN" };
    const arjun = await person(s.workspaceId, "MANAGER", "Arjun");
    const idle = await person(s.workspaceId, "MANAGER", "Idle");
    const neha = await person(s.workspaceId, "MEMBER", "Neha");
    const farah = await person(s.workspaceId, "GUEST", "Farah");
    const data = forWorkspace(admin, db);
    const acme = await data.clients.create("Acme Retail");
    const northstar = await data.clients.create("Northstar Clinics");
    // After the clients: a client user belongs to one of them.
    const asha = await person(s.workspaceId, "CLIENT", "Asha");
    await data.clients.addManagers(acme.id, [arjun.membershipId]);
    const statuses = await workspaceStatuses(data);
    await db.task.create({
      data: {
        workspaceId: s.workspaceId,
        number: 1,
        title: "Neha's task",
        ownerId: neha.membershipId,
        assignedById: admin.membershipId,
        statusId: statuses[0].id,
        clientId: acme.id,
      },
    });
    return { admin, arjun, idle, neha, farah, asha, acme, northstar };
  };
  return { a: await build(seeded.a), b: await build(seeded.b) };
}

async function ok(actor: WorkActor, text: string) {
  const result = await previewQuickAdd(actor, text, NOW, db);
  if (result.status !== "ok") throw new Error(`Expected ok, got ${result.status}`);
  return result;
}

describe("previewQuickAdd", () => {
  it("offers an Admin every client of their own workspace and no other", async () => {
    const { a, b } = await world();
    const result = await ok(a.admin, "northstar review friday high");
    expect(result.options.clients.map((c) => c.id).sort()).toEqual(
      [a.acme.id, a.northstar.id].sort(),
    );
    expect(result.options.clientRequired).toBe(false);
    expect(result.options.ownerFixed).toBe(false);
    expect(result.parsed).toMatchObject({
      clientId: a.northstar.id,
      title: "review",
      dueDate: "2026-12-11",
      priority: "HIGH",
    });
    expect(
      result.options.clients.some(
        (c) => c.id === b.acme.id || c.id === b.northstar.id,
      ),
    ).toBe(false);
  });

  it("never reads another workspace's client name out of the text", async () => {
    const { a, b } = await world();
    const other = await forWorkspace(b.admin, db).clients.create(
      "Zebra Holdings",
    );
    const result = await ok(a.admin, "Zebra Holdings plan");
    expect(result.parsed.clientId).toBe("");
    expect(result.options.clients.map((c) => c.id)).not.toContain(other.id);
  });

  it("offers a Manager only their assigned clients, and requires one", async () => {
    const { a } = await world();
    const result = await ok(a.arjun, "northstar clinics review");
    expect(result.options.clients.map((c) => c.id)).toEqual([a.acme.id]);
    expect(result.options.clientRequired).toBe(true);
    // Northstar is not theirs, so it stays in the title.
    expect(result.parsed.clientId).toBe("");
    expect(result.parsed.title).toBe("northstar clinics review");
    expect((await ok(a.arjun, "acme review")).parsed.clientId).toBe(a.acme.id);
  });

  it("tells a Manager with no clients there is nothing to choose", async () => {
    const { a } = await world();
    expect(await previewQuickAdd(a.idle, "acme review", NOW, db)).toEqual({
      status: "no-clients",
    });
  });

  it("offers a Member only clients they own tasks in, for themselves only", async () => {
    const { a } = await world();
    const result = await ok(a.neha, "northstar acme review");
    expect(result.options.clients.map((c) => c.id)).toEqual([a.acme.id]);
    expect(result.options.ownerFixed).toBe(true);
    expect(result.options.clientRequired).toBe(false);
    expect(result.options.owners.map((o) => o.id)).toEqual([a.neha.membershipId]);
  });

  it("works from the workspace's local day, not the server's", async () => {
    const { a } = await world();
    // 23:00 UTC on the 8th is already the 9th in Asia/Kolkata.
    const late = new Date("2026-12-08T23:00:00Z");
    const result = await previewQuickAdd(a.admin, "review today", late, db);
    expect(result).toMatchObject({ parsed: { dueDate: "2026-12-09" } });
  });

  it.each(["guest", "asha"] as const)("refuses %s", async (who) => {
    const { a } = await world();
    const actor = who === "guest" ? a.farah : a.asha;
    expect(await previewQuickAdd(actor, "acme review", NOW, db)).toEqual({
      status: "denied",
    });
  });
});
