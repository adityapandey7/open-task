// S26: My Work sections (Waiting on others, To review, Assigned by me) by role,
// by status category and status role, and across workspaces.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { forWorkspace } from "../../src/server/data";
import { createDbClient } from "../../src/server/db";
import type { WorkActor } from "../../src/server/work/actor";
import { getWorkSection } from "../../src/server/work/my-work";
import {
  getStatusSettings,
  removeStatus,
  renameStatus,
} from "../../src/server/work/status-settings";
import { workspaceStatuses } from "../../src/server/work/statuses";
import { WORK_SECTIONS, type WorkSectionId } from "../../src/lib/work-sections";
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

// 13:30 in Asia/Kolkata on Wed 9 Dec 2026.
const NOW = new Date("2026-12-09T08:00:00Z");
const D = (iso: string) => new Date(`${iso}T00:00:00Z`);

type Role = WorkActor["role"];

async function person(
  workspaceId: string,
  role: Role,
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

async function build(seeded: { workspaceId: string; membershipId: string }) {
  const { workspaceId } = seeded;
  const admin: WorkActor = { ...seeded, role: "ADMIN" };
  const arjun = await person(workspaceId, "MANAGER", "Arjun");
  const rahul = await person(workspaceId, "MANAGER", "Rahul");
  const idle = await person(workspaceId, "MANAGER", "Idle");
  const neha = await person(workspaceId, "MEMBER", "Neha");
  const farah = await person(workspaceId, "GUEST", "Farah");
  const asha = await person(workspaceId, "CLIENT", "Asha");
  const data = forWorkspace(admin, db);
  const acme = await data.clients.create("Acme Retail");
  await data.clients.addManagers(acme.id, [arjun.membershipId]);
  const northstar = await data.clients.create("Northstar");
  await data.clients.addManagers(northstar.id, [rahul.membershipId]);
  await workspaceStatuses(data);
  return {
    admin,
    arjun,
    rahul,
    idle,
    neha,
    farah,
    asha,
    acme,
    northstar,
    data,
  };
}
type World = Awaited<ReturnType<typeof build>>;

let number = 0;
async function task(
  w: World,
  title: string,
  options: {
    owner: WorkActor;
    by?: WorkActor;
    status?: string;
    client?: { id: string } | null;
    due?: string | null;
  },
) {
  await db.task.create({
    data: {
      workspaceId: w.admin.workspaceId,
      number: ++number,
      title,
      ownerId: options.owner.membershipId,
      assignedById: (options.by ?? w.admin).membershipId,
      statusId: (
        await db.taskStatus.findFirstOrThrow({
          where: {
            workspaceId: w.admin.workspaceId,
            name: options.status ?? "Not started",
          },
        })
      ).id,
      clientId: options.client?.id ?? null,
      dueDate: options.due ? D(options.due) : null,
    },
  });
}

async function world() {
  const seeded = await seedTwoWorkspaces(db);
  return { a: await build(seeded.a), b: await build(seeded.b) };
}

async function rows(actor: WorkActor, id: WorkSectionId) {
  const section = await getWorkSection(actor, id, NOW, db);
  return section && section.rows.map((r) => r.title);
}

describe("the review status", () => {
  it("is the default Under review, set when statuses are first added", async () => {
    const { a } = await world();
    const roles = (await a.data.statuses.list()).filter((s) => s.role);
    expect(roles.map((s) => [s.name, s.role])).toEqual([
      ["Under review", "REVIEW"],
      ["Waiting for client", "CLIENT_REVIEW"],
      ["Changes requested", "CHANGES"],
    ]);
  });

  it("is told apart from a status that only has the same name", async () => {
    const { a } = await world();
    const review = await a.data.statuses.list();
    const id = review.find((s) => s.role === "REVIEW")!.id;
    await db.taskStatus.update({ where: { id }, data: { name: "Sign-off" } });
    await db.taskStatus.create({
      data: {
        workspaceId: a.admin.workspaceId,
        name: "Under review",
        category: "ACTIVE",
        position: 99,
      },
    });
    const decoy = (await a.data.statuses.list()).find(
      (s) => s.name === "Under review",
    )!;
    expect(decoy.role).toBeNull();
    await task(a, "real review", {
      owner: a.neha,
      status: "Sign-off",
      client: a.acme,
    });
    await task(a, "looks like review", {
      owner: a.neha,
      status: "Under review",
      client: a.acme,
    });
    expect(await rows(a.arjun, "review")).toEqual(["real review"]);
  });
});

describe("Waiting on others", () => {
  it("lists the actor's own Waiting-category tasks, oldest due first, undated last", async () => {
    const { a } = await world();
    await task(a, "late", {
      owner: a.neha,
      status: "Waiting for client",
      due: "2026-12-12",
    });
    await task(a, "early", {
      owner: a.neha,
      status: "Changes requested",
      due: "2026-12-04",
    });
    await task(a, "undated", { owner: a.neha, status: "Waiting for client" });
    await task(a, "not waiting", { owner: a.neha, status: "In progress" });
    await task(a, "parked", { owner: a.neha, status: "Parked" });
    await task(a, "not mine", {
      owner: a.farah,
      status: "Waiting for client",
    });
    const section = (await getWorkSection(a.neha, "waiting", NOW, db))!;
    expect(section.rows.map((r) => r.title)).toEqual([
      "early",
      "late",
      "undated",
    ]);
    expect(section.rows.map((r) => r.overdue)).toEqual([true, false, false]);
    expect(section.rows.map((r) => r.due)).toEqual(["4 Dec", "12 Dec", null]);
  });

  it("goes by category, so a renamed Waiting status still counts", async () => {
    const { a } = await world();
    await db.taskStatus.updateMany({
      where: { workspaceId: a.admin.workspaceId, name: "Waiting for client" },
      data: { name: "Blocked" },
    });
    await db.taskStatus.updateMany({
      where: { workspaceId: a.admin.workspaceId, name: "Completed" },
      data: { name: "Waiting for client" },
    });
    await task(a, "blocked", { owner: a.neha, status: "Blocked" });
    await task(a, "named waiting, but done", {
      owner: a.neha,
      status: "Waiting for client",
    });
    expect(await rows(a.neha, "waiting")).toEqual(["blocked"]);
  });

  it("is there for every internal role, within what they can see", async () => {
    const { a } = await world();
    await task(a, "admin's", {
      owner: a.admin,
      status: "Waiting for client",
    });
    await task(a, "arjun's, in his client", {
      owner: a.arjun,
      status: "Waiting for client",
      client: a.acme,
    });
    await task(a, "arjun's, elsewhere", {
      owner: a.arjun,
      status: "Waiting for client",
      client: a.northstar,
    });
    await task(a, "farah's", {
      owner: a.farah,
      status: "Waiting for client",
      client: a.acme,
    });
    expect(await rows(a.admin, "waiting")).toEqual(["admin's"]);
    expect(await rows(a.arjun, "waiting")).toEqual(["arjun's, in his client"]);
    const guest = (await getWorkSection(a.farah, "waiting", NOW, db))!;
    expect(guest.rows.map((r) => r.title)).toEqual(["farah's"]);
    expect(guest.showClient).toBe(false);
    expect(guest.rows[0].client).toBeNull();
  });
});

describe("To review", () => {
  it("shows an Admin every client's review tasks, never their own", async () => {
    const { a } = await world();
    await task(a, "acme", {
      owner: a.neha,
      status: "Under review",
      client: a.acme,
      due: "2026-12-11",
    });
    await task(a, "northstar", {
      owner: a.neha,
      status: "Under review",
      client: a.northstar,
      due: "2026-12-10",
    });
    await task(a, "no client", { owner: a.neha, status: "Under review" });
    await task(a, "admin's own", {
      owner: a.admin,
      status: "Under review",
      client: a.acme,
    });
    await task(a, "in progress", {
      owner: a.neha,
      status: "In progress",
      client: a.acme,
    });
    expect(await rows(a.admin, "review")).toEqual([
      "northstar",
      "acme",
      "no client",
    ]);
  });

  it("shows a Manager only assigned clients, never their own tasks", async () => {
    const { a } = await world();
    await task(a, "acme", {
      owner: a.neha,
      status: "Under review",
      client: a.acme,
    });
    await task(a, "northstar", {
      owner: a.neha,
      status: "Under review",
      client: a.northstar,
    });
    await task(a, "arjun's own", {
      owner: a.arjun,
      status: "Under review",
      client: a.acme,
    });
    await task(a, "no client", { owner: a.neha, status: "Under review" });
    const section = (await getWorkSection(a.arjun, "review", NOW, db))!;
    expect(section.rows.map((r) => [r.title, r.client, r.owner])).toEqual([
      ["acme", "Acme Retail", "Neha"],
    ]);
    expect(await rows(a.rahul, "review")).toEqual(["northstar"]);
  });

  it("is empty, not missing, for a Manager with no clients", async () => {
    const { a } = await world();
    await task(a, "acme", {
      owner: a.neha,
      status: "Under review",
      client: a.acme,
    });
    expect(await rows(a.idle, "review")).toEqual([]);
  });

  it("is missing for a Member, a Guest and a Client user", async () => {
    const { a } = await world();
    await task(a, "acme", {
      owner: a.neha,
      status: "Under review",
      client: a.acme,
    });
    for (const who of [a.neha, a.farah, a.asha]) {
      expect(await getWorkSection(who, "review", NOW, db)).toBeNull();
    }
  });

  it("still finds the review status after it is renamed in settings", async () => {
    const { a } = await world();
    await task(a, "acme", {
      owner: a.neha,
      status: "Under review",
      client: a.acme,
    });
    const settings = (await getStatusSettings(a.admin, db))!;
    const review = settings.statuses.find((s) => s.role === "REVIEW")!;
    expect(review.name).toBe("Under review");
    expect(
      await renameStatus(a.admin, settings.revision, review.id, "Sign-off", db),
    ).toEqual({ status: "ok", name: "Sign-off" });
    const after = (await getWorkSection(a.arjun, "review", NOW, db))!;
    expect(after.rows.map((r) => [r.title, r.status.name])).toEqual([
      ["acme", "Sign-off"],
    ]);
    expect(
      (await getStatusSettings(a.admin, db))!.statuses.find(
        (s) => s.id === review.id,
      )!.role,
    ).toBe("REVIEW");
  });
});

describe("Assigned by me", () => {
  it("lists open tasks given to someone else, with the owner", async () => {
    const { a } = await world();
    await task(a, "to neha", {
      owner: a.neha,
      by: a.arjun,
      client: a.acme,
      due: "2026-12-15",
    });
    await task(a, "finished", {
      owner: a.neha,
      by: a.arjun,
      client: a.acme,
      status: "Completed",
    });
    await task(a, "parked", {
      owner: a.neha,
      by: a.arjun,
      client: a.acme,
      status: "Parked",
    });
    await task(a, "to myself", { owner: a.arjun, by: a.arjun, client: a.acme });
    await task(a, "by someone else", {
      owner: a.neha,
      by: a.admin,
      client: a.acme,
    });
    const section = (await getWorkSection(a.arjun, "assigned", NOW, db))!;
    expect(section.rows.map((r) => [r.title, r.owner])).toEqual([
      ["to neha", "Neha"],
      ["parked", "Neha"],
    ]);
  });

  it("drops tasks the Manager can no longer see", async () => {
    const { a } = await world();
    await task(a, "in acme", { owner: a.neha, by: a.arjun, client: a.acme });
    await task(a, "moved away", {
      owner: a.neha,
      by: a.arjun,
      client: a.northstar,
    });
    expect(await rows(a.arjun, "assigned")).toEqual(["in acme"]);
  });

  it("shows an Admin everything they assigned, in any client", async () => {
    const { a } = await world();
    await task(a, "one", { owner: a.neha, client: a.northstar });
    await task(a, "two", { owner: a.arjun });
    await task(a, "mine", { owner: a.admin });
    expect(await rows(a.admin, "assigned")).toEqual(["one", "two"]);
  });

  it("is missing for a Member, a Guest and a Client user", async () => {
    const { a } = await world();
    for (const who of [a.neha, a.farah, a.asha]) {
      expect(await getWorkSection(who, "assigned", NOW, db)).toBeNull();
    }
  });
});

describe("every section", () => {
  it("never shows another workspace's tasks", async () => {
    const { a, b } = await world();
    for (const w of [a, b]) {
      await task(w, `waiting ${w === a ? "ours" : "theirs"}`, {
        owner: w.admin,
        status: "Waiting for client",
      });
      await task(w, `review ${w === a ? "ours" : "theirs"}`, {
        owner: w.neha,
        status: "Under review",
      });
      await task(w, `assigned ${w === a ? "ours" : "theirs"}`, {
        owner: w.neha,
      });
    }
    expect(await rows(a.admin, "waiting")).toEqual(["waiting ours"]);
    expect(await rows(a.admin, "review")).toEqual(["review ours"]);
    expect(await rows(a.admin, "assigned")).toEqual([
      "review ours",
      "assigned ours",
    ]);
    // The other workspace's membership id on this workspace's actor.
    const crossed = { ...a.admin, membershipId: b.admin.membershipId };
    for (const id of WORK_SECTIONS) {
      if (id === "review") continue;
      expect(await rows(crossed, id)).toEqual([]);
    }
  });

  it("has nothing for a Client user", async () => {
    const { a } = await world();
    for (const id of WORK_SECTIONS) {
      expect(await getWorkSection(a.asha, id, NOW, db)).toBeNull();
    }
  });
});

describe("removing the review status", () => {
  it("is refused while it is the only one with that role", async () => {
    const { a } = await world();
    const settings = (await getStatusSettings(a.admin, db))!;
    const review = settings.statuses.find((s) => s.role === "REVIEW")!;
    // Another ACTIVE status exists, so the category rule alone would allow it.
    expect(
      settings.statuses.filter((s) => s.category === review.category).length,
    ).toBeGreaterThan(1);
    expect(
      await removeStatus(a.admin, settings.revision, review.id, null, db),
    ).toEqual({ status: "last-with-role", role: "REVIEW" });
    expect(
      (await a.data.statuses.list()).some((s) => s.id === review.id),
    ).toBe(true);
  });

  it("is allowed again once another status has the role", async () => {
    const { a } = await world();
    await a.data.statuses.create({
      name: "Client sign-off",
      category: "ACTIVE",
      role: "REVIEW",
      position: 8,
    });
    const settings = (await getStatusSettings(a.admin, db))!;
    const review = settings.statuses.find((s) => s.name === "Under review")!;
    expect(
      await removeStatus(a.admin, settings.revision, review.id, null, db),
    ).toMatchObject({ status: "ok", name: "Under review" });
  });

  it("still refuses removing the last status of a category first", async () => {
    const { a } = await world();
    const settings = (await getStatusSettings(a.admin, db))!;
    const parked = settings.statuses.find((s) => s.name === "Parked")!;
    expect(
      await removeStatus(a.admin, settings.revision, parked.id, null, db),
    ).toEqual({ status: "last-in-category" });
  });
});
