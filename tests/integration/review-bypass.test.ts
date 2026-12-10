// S112: a task under review is completed only by someone who could decide the
// review, whichever way the status is changed.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { localToday } from "../../src/lib/work-day";
import { forWorkspace } from "../../src/server/data";
import { createDbClient } from "../../src/server/db";
import type { WorkActor } from "../../src/server/work/actor";
import { getMyWork } from "../../src/server/work/my-work";
import { workspaceStatuses } from "../../src/server/work/statuses";
import { getStatusPanel, setStatus } from "../../src/server/work/task-status";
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

async function world() {
  const { a: seeded } = await seedTwoWorkspaces(db);
  const { workspaceId } = seeded;
  const admin: WorkActor = { ...seeded, role: "ADMIN" };
  const arjun = await person(workspaceId, "MANAGER", "Arjun Mehta");
  const rahul = await person(workspaceId, "MANAGER", "Rahul Verma");
  const neha = await person(workspaceId, "MEMBER", "Neha Iyer");
  const farah = await person(workspaceId, "GUEST", "Farah Khan");
  const data = forWorkspace(admin, db);
  const acme = await data.clients.create("Acme Retail");
  await data.clients.addManagers(acme.id, [arjun.membershipId]);
  const statuses = await workspaceStatuses(data);
  const id = (name: string) => statuses.find((s) => s.name === name)!.id;
  return { admin, arjun, rahul, neha, farah, acme, id, workspaceId };
}
type World = Awaited<ReturnType<typeof world>>;

let number = 5000;
async function task(
  w: World,
  owner: WorkActor,
  status = "Under review",
  statusId?: string,
) {
  const n = ++number;
  const row = await db.task.create({
    data: {
      workspaceId: w.workspaceId,
      number: n,
      title: `Task ${n}`,
      ownerId: owner.membershipId,
      assignedById: w.admin.membershipId,
      statusId: statusId ?? w.id(status),
      clientId: w.acme.id,
    },
  });
  return { key: `T-${n}`, id: row.id };
}

const statusName = (id: string) =>
  db.task
    .findUniqueOrThrow({ where: { id }, select: { status: true } })
    .then((r) => r.status.name);

describe("setStatus out of review", () => {
  it.each([
    ["Member", "neha"],
    ["Guest", "farah"],
    ["Manager of the client who owns it", "arjun"],
  ] as const)("refuses %s completing their own task", async (_n, who) => {
    const w = await world();
    const t = await task(w, w[who]);
    expect(await setStatus(w[who], t.key, w.id("Completed"), 0, db)).toEqual({
      status: "review-pending",
    });
    expect(await statusName(t.id)).toBe("Under review");
  });

  it("lets an Admin complete it, even their own", async () => {
    const w = await world();
    const t = await task(w, w.neha);
    expect(await setStatus(w.admin, t.key, w.id("Completed"), 0, db)).toEqual({
      status: "ok",
      name: "Completed",
    });
    const mine = await task(w, w.admin);
    expect(
      await setStatus(w.admin, mine.key, w.id("Completed"), 0, db),
    ).toMatchObject({ status: "ok" });
  });

  it("lets a Manager of the client, who does not own it, complete it", async () => {
    const w = await world();
    const t = await task(w, w.neha);
    expect(await setStatus(w.arjun, t.key, w.id("Completed"), 0, db)).toEqual({
      status: "ok",
      name: "Completed",
    });
  });

  it("does not let a Manager of another client touch it", async () => {
    const w = await world();
    const t = await task(w, w.neha);
    expect(await setStatus(w.rahul, t.key, w.id("Completed"), 0, db)).toEqual({
      status: "denied",
    });
  });

  it("lets the owner move it to any other status", async () => {
    const w = await world();
    const back = await task(w, w.neha);
    expect(await setStatus(w.neha, back.key, w.id("In progress"), 0, db)).toEqual(
      { status: "ok", name: "In progress" },
    );
    const parked = await task(w, w.arjun);
    expect(
      await setStatus(w.arjun, parked.key, w.id("Parked"), 0, db),
    ).toMatchObject({ status: "ok" });
  });

  it("only holds back Completed while under review", async () => {
    const w = await world();
    const t = await task(w, w.neha, "In progress");
    expect(await setStatus(w.neha, t.key, w.id("Completed"), 0, db)).toEqual({
      status: "ok",
      name: "Completed",
    });
  });

  it("goes by the review role, not a status named Under review", async () => {
    const w = await world();
    const decoy = await db.taskStatus.create({
      data: {
        workspaceId: w.workspaceId,
        name: "Under review (old)",
        category: "ACTIVE",
        position: 95,
      },
    });
    const t = await task(w, w.neha, "", decoy.id);
    expect(await setStatus(w.neha, t.key, w.id("Completed"), 0, db)).toMatchObject(
      { status: "ok" },
    );
    // Renamed, the real review status still holds.
    await db.taskStatus.update({
      where: { id: w.id("Under review") },
      data: { name: "Sign-off" },
    });
    const real = await task(w, w.neha);
    expect(await setStatus(w.neha, real.key, w.id("Completed"), 0, db)).toEqual({
      status: "review-pending",
    });
  });

  it("tells the status panel and My Work who is waiting for a reviewer", async () => {
    const w = await world();
    const t = await task(w, w.neha);
    expect((await getStatusPanel(w.neha, t.key, db))!.waitingForReviewer).toBe(
      true,
    );
    expect((await getStatusPanel(w.admin, t.key, db))!.waitingForReviewer).toBe(
      false,
    );
    expect((await getStatusPanel(w.arjun, t.key, db))!.waitingForReviewer).toBe(
      false,
    );
    const own = await task(w, w.arjun);
    expect((await getStatusPanel(w.arjun, own.key, db))!.waitingForReviewer).toBe(
      true,
    );
    const open = await task(w, w.neha, "In progress");
    expect((await getStatusPanel(w.neha, open.key, db))!.waitingForReviewer).toBe(
      false,
    );

    const now = new Date();
    await db.task.updateMany({
      where: { id: { in: [t.id, own.id] } },
      data: { dueDate: localToday(now) },
    });
    const rows = async (actor: WorkActor) => {
      const work = (await getMyWork(actor, now, db))!;
      return [...work.today, ...work.upcoming.flatMap((d) => d.rows)];
    };
    expect((await rows(w.neha)).find((r) => r.key === t.key)).toMatchObject({
      waitingForReviewer: true,
    });
    expect((await rows(w.arjun)).find((r) => r.key === own.key)).toMatchObject({
      waitingForReviewer: true,
    });
  });
});
