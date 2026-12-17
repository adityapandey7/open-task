// E07 S62: overdue escalation against a real database. The day's check (08:00
// India time, scheduled by the tick) alerts a task's owner once when it is first
// overdue, and the client's Manager (else the Admins) once when it has been
// overdue for 2 calendar days. It stops for a task that is Done, Parked or
// re-dated, starts a new cycle for a new due date, never alerts the same person
// twice for one due date however often or by however many runners it runs, and
// delivery checks the person and their consent again. Fake providers only. Every
// assertion is about rows this test made, in its own workspaces.
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import {
  escalationKey,
  NOTIFY_DELIVER_JOB,
  NOTIFY_ESCALATION_JOB,
} from "../../src/lib/notification";
import { forWorkspace } from "../../src/server/data";
import { createDbClient } from "../../src/server/db";
import { FakeEmailProvider } from "../../src/server/email";
import { runDueJobs } from "../../src/server/jobs";
import { jobHandlers } from "../../src/server/jobs/handlers";
import { seedNotifyTicks } from "../../src/server/jobs/notify-tick";
import { notify } from "../../src/server/notify";
import { notifyEscalationHandler } from "../../src/server/notify/escalation";
import { FakeWhatsAppProvider } from "../../src/server/whatsapp";
import type { WorkActor } from "../../src/server/work/actor";
import { getPanel } from "../../src/server/work/notifications";
import { workspaceStatuses } from "../../src/server/work/statuses";
import { createTask } from "../../src/server/work/tasks";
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

const hex = () => randomBytes(8).toString("hex");
const DAY_MS = 86_400_000;
/** 08:30 India time on Fri 11 Dec, Sat 12, Sun 13 and Mon 14 Dec 2026. */
const FRI = new Date("2026-12-11T03:00:00Z");
const SAT = new Date("2026-12-12T03:00:00Z");
const SUN = new Date("2026-12-13T03:00:00Z");
const MON = new Date("2026-12-14T03:00:00Z");
/** The task of most tests is due on the Thursday before. */
const THU = "2026-12-10";

async function person(
  workspaceId: string,
  role: WorkActor["role"],
  name: string,
  clientId: string | null = null,
): Promise<WorkActor & { email: string; userId: string }> {
  const email = `${hex()}@example.test`;
  const user = await db.user.create({ data: { email, name } });
  const { id } = await db.membership.create({
    data: { workspaceId, userId: user.id, role, clientId },
  });
  return { workspaceId, membershipId: id, role, clientId, email, userId: user.id };
}
type Person = Awaited<ReturnType<typeof person>>;

async function build(seeded: { workspaceId: string; membershipId: string }) {
  const { workspaceId } = seeded;
  const tag = hex();
  const admin: WorkActor = { ...seeded, role: "ADMIN" };
  const adminEmail = (
    await db.membership.findUniqueOrThrow({
      where: { id: seeded.membershipId },
      select: { user: { select: { email: true, id: true } } },
    })
  ).user;
  const arjun = await person(workspaceId, "MANAGER", `Arjun ${tag}`);
  const rahul = await person(workspaceId, "MANAGER", `Rahul ${tag}`);
  const neha = await person(workspaceId, "MEMBER", `Neha ${tag}`);
  const farah = await person(workspaceId, "GUEST", `Farah ${tag}`);
  const data = forWorkspace(admin, db);
  const acme = await data.clients.create(`Acme ${tag}`);
  // No Manager at all: the Admins hear of its overdue work.
  const loose = await data.clients.create(`Loose ${tag}`);
  await data.clients.addManagers(acme.id, [arjun.membershipId]);
  const anita = await person(workspaceId, "CLIENT", `Anita ${tag}`, acme.id);
  const statuses = await workspaceStatuses(data);
  const adminPerson = {
    ...admin,
    email: adminEmail.email,
    userId: adminEmail.id,
  } as Person;
  return { admin: adminPerson, arjun, rahul, neha, farah, acme, loose, anita, data, tag, statuses };
}
type World = Awaited<ReturnType<typeof build>>;

async function world() {
  const seeded = await seedTwoWorkspaces(db);
  return { a: await build(seeded.a), b: await build(seeded.b) };
}

async function task(
  w: World,
  options: {
    owner: WorkActor;
    title?: string;
    due?: string;
    status?: string;
    client?: "acme" | "loose" | "none";
  },
) {
  const title = options.title ?? `Task ${hex()}`;
  const client = options.client ?? "acme";
  const made = await createTask(
    w.admin,
    {
      title,
      description: "",
      clientId: client === "none" ? "" : w[client].id,
      projectId: "",
      ownerId: options.owner.membershipId,
      statusId: "",
      priority: "MEDIUM",
      startDate: "",
      dueDate: options.due ?? THU,
    },
    db,
  );
  if (made.status !== "ok") throw new Error(JSON.stringify(made));
  const row = await db.task.findFirstOrThrow({
    where: { workspaceId: w.admin.workspaceId, number: Number(made.key.slice(2)) },
  });
  if (options.status) await setStatus(w, row.id, options.status);
  return { key: made.key, id: row.id, title };
}

const setStatus = (w: World, taskId: string, name: string) =>
  db.task.update({
    where: { id: taskId },
    data: { statusId: w.statuses.find((s) => s.name === name)!.id },
  });
const redate = (taskId: string, due: string) =>
  db.task.update({ where: { id: taskId }, data: { dueDate: new Date(`${due}T00:00:00Z`) } });

const ALERT = /\] (Overdue:|Still overdue after)/;
/** The overdue emails to a person, oldest first. */
async function alertsTo(who: Pick<Person, "workspaceId" | "email">) {
  return (
    await db.outboundEmail.findMany({
      where: { workspaceId: who.workspaceId, to: who.email },
      orderBy: { createdAt: "asc" },
    })
  ).filter((mail) => ALERT.test(mail.subject));
}
const chatsTo = (who: Person, template: string) =>
  db.outboundWhatsApp.findMany({
    where: { workspaceId: who.workspaceId, userId: who.userId, template },
    orderBy: { createdAt: "asc" },
  });
const rowsFor = (who: Pick<Person, "membershipId">, event: "OVERDUE_OWNER" | "OVERDUE_MANAGER") =>
  db.notification.findMany({ where: { recipientId: who.membershipId, event } });

function providers() {
  const email = new FakeEmailProvider();
  const whatsapp = new FakeWhatsAppProvider();
  return {
    email,
    whatsapp,
    handlers: jobHandlers({}, { email: { provider: email }, whatsapp: { provider: whatsapp } }),
  };
}
type Providers = ReturnType<typeof providers>;

const scoped = (w: World, kind: string) => `${kind}:${w.admin.workspaceId}:`;

/** What the scheduler does at `now`: the tick, the day's check, then the deliveries. */
async function morning(w: World, p: Providers, now: Date) {
  await seedNotifyTicks(now, db);
  await runDueJobs({ now, handlers: p.handlers, db, dedupePrefix: scoped(w, "notify.tick") });
  const check = await runDueJobs({
    now,
    handlers: p.handlers,
    db,
    dedupePrefix: scoped(w, NOTIFY_ESCALATION_JOB),
  });
  await deliver(w, p, now);
  return check;
}

const deliver = (w: World, p: Providers, now: Date) =>
  runDueJobs({
    now: new Date(now.getTime() + 60_000),
    handlers: p.handlers,
    db,
    dedupePrefix: scoped(w, NOTIFY_DELIVER_JOB),
  });

/** Runs the workspace's check for `now` directly, as a repeat or a second runner would. */
async function checkAgain(w: World, now: Date) {
  const job = await db.scheduledJob.findFirstOrThrow({
    where: { workspaceId: w.admin.workspaceId, kind: NOTIFY_ESCALATION_JOB },
    orderBy: { runAt: "desc" },
  });
  await notifyEscalationHandler()(job, { now, db });
}

async function wantsWhatsApp(who: Person) {
  await db.user.update({
    where: { id: who.userId },
    data: {
      phone: "+919876543210",
      whatsappOptInAt: new Date(Date.now() - DAY_MS),
      whatsappOptOutAt: null,
    },
  });
}

describe("the owner's alert", () => {
  it("goes to the owner once, the first morning the task is overdue, and to nobody else", async () => {
    const { a } = await world();
    const p = providers();
    const t = await task(a, { owner: a.neha });

    expect(await morning(a, p, FRI)).toMatchObject({ claimed: 1, failed: 0 });
    const [mail, ...rest] = await alertsTo(a.neha);
    expect(rest).toEqual([]);
    expect(mail.subject).toBe(`[#${t.key}] Overdue: ${t.title}`);
    expect(mail.body).toContain(`${t.key} was due on Thu 10 Dec 2026 and is not done yet.`);
    expect(mail.body).toContain("Due: Thu 10 Dec 2026 (1 day ago)");
    // Who hears next and when: the Manager of the client, on Saturday.
    expect(mail.body).toContain(`If it is still overdue on Sat 12 Dec, Arjun ${a.tag}, the Manager for Acme ${a.tag}, will be told.`);
    expect(mail.status).toBe("SENT");
    expect(p.email.sent.filter((m) => m.to === a.neha.email)).toHaveLength(1);

    // In the bell: a row with no actor, shown in the app.
    const rows = await rowsFor(a.neha, "OVERDUE_OWNER");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      actorId: null,
      inApp: true,
      dedupeKey: escalationKey("owner", t.id, new Date(`${THU}T00:00:00Z`)),
    });
    // Nobody else is told on the first morning, the Manager included.
    expect(await alertsTo(a.arjun)).toEqual([]);
    expect(await alertsTo(a.admin)).toEqual([]);
    expect(await rowsFor(a.arjun, "OVERDUE_MANAGER")).toEqual([]);
  });

  it("is not sent for a task that is due today or later, or has no due date", async () => {
    const { a } = await world();
    const p = providers();
    await task(a, { owner: a.neha, due: "2026-12-11" });
    await task(a, { owner: a.neha, due: "2026-12-30" });
    await morning(a, p, FRI);
    expect(await alertsTo(a.neha)).toEqual([]);
    expect(await rowsFor(a.neha, "OVERDUE_OWNER")).toEqual([]);
  });

  it("is not repeated on later days, by a repeated run or by two runners at once", async () => {
    const { a } = await world();
    const p = providers();
    await task(a, { owner: a.neha });
    await morning(a, p, FRI);

    await checkAgain(a, FRI);
    await Promise.all([checkAgain(a, FRI), checkAgain(a, FRI), checkAgain(a, FRI)]);
    await deliver(a, p, FRI);
    for (const day of [SAT, SUN, MON]) await morning(a, p, day);

    expect(await rowsFor(a.neha, "OVERDUE_OWNER")).toHaveLength(1);
    expect(await alertsTo(a.neha)).toHaveLength(1);
    expect(p.email.sent.filter((m) => m.to === a.neha.email && ALERT.test(m.subject))).toHaveLength(1);
  });
});

describe("the manager's alert", () => {
  it("goes to the client's Manager once, when the task has been overdue 2 days, weekend or not", async () => {
    const { a } = await world();
    const p = providers();
    const t = await task(a, { owner: a.neha });
    await morning(a, p, FRI);
    expect(await alertsTo(a.arjun)).toEqual([]);

    await morning(a, p, SAT);
    const [mail, ...rest] = await alertsTo(a.arjun);
    expect(rest).toEqual([]);
    expect(mail.subject).toBe(`[#${t.key}] Still overdue after 2 days: ${t.title}`);
    expect(mail.body).toContain(`Neha ${a.tag} owns it and was alerted on Fri 11 Dec.`);
    expect(mail.body).toContain("Due: Thu 10 Dec 2026 (2 days overdue)");
    expect(mail.body).toContain(`You get this because you are the Manager assigned to Acme ${a.tag}.`);
    expect(mail.status).toBe("SENT");

    // The owner is not alerted again on that day, and no one else is told.
    expect(await alertsTo(a.neha)).toHaveLength(1);
    expect(await alertsTo(a.rahul)).toEqual([]);
    expect(await alertsTo(a.admin)).toEqual([]);
    expect(await rowsFor(a.arjun, "OVERDUE_MANAGER")).toHaveLength(1);

    // Never again for this due date, by later days or repeated runs.
    await checkAgain(a, SAT);
    await Promise.all([checkAgain(a, SAT), checkAgain(a, SAT)]);
    for (const day of [SUN, MON]) await morning(a, p, day);
    expect(await alertsTo(a.arjun)).toHaveLength(1);
    expect(await rowsFor(a.arjun, "OVERDUE_MANAGER")).toHaveLength(1);
    expect(await alertsTo(a.neha)).toHaveLength(1);
  });

  it("goes to every Admin when the client has no Manager, or the task has no client", async () => {
    const { a } = await world();
    const p = providers();
    const loose = await task(a, { owner: a.neha, client: "loose" });
    const none = await task(a, { owner: a.farah, client: "none" });
    await morning(a, p, FRI);
    await morning(a, p, SAT);
    const mails = await alertsTo(a.admin);
    expect(mails.map((mail) => mail.subject).sort()).toEqual(
      [
        `[#${loose.key}] Still overdue after 2 days: ${loose.title}`,
        `[#${none.key}] Still overdue after 2 days: ${none.title}`,
      ].sort(),
    );
    expect(mails.find((mail) => mail.subject.includes(loose.key))!.body).toContain(
      "no Manager is assigned to",
    );
    expect(mails.find((mail) => mail.subject.includes(none.key))!.body).toContain("the task has no client");
    // The Manager of another client is not told.
    expect(await alertsTo(a.arjun)).toEqual([]);
  });

  it("goes to the Admins when the Manager is deactivated", async () => {
    const { a } = await world();
    const p = providers();
    await task(a, { owner: a.neha });
    await db.membership.update({ where: { id: a.arjun.membershipId }, data: { deactivatedAt: new Date(FRI.getTime() - DAY_MS) } });
    await morning(a, p, FRI);
    await morning(a, p, SAT);
    expect(await alertsTo(a.arjun)).toEqual([]);
    expect(await alertsTo(a.admin)).toHaveLength(1);
  });

  it("goes to the Admins when the owner is also the client's Manager, never twice to the owner", async () => {
    const { a } = await world();
    const p = providers();
    const t = await task(a, { owner: a.arjun });
    await morning(a, p, FRI);
    await morning(a, p, SAT);
    // Arjun owns it and manages the client: he had the owner alert, and only that.
    const mails = await alertsTo(a.arjun);
    expect(mails.map((mail) => mail.subject)).toEqual([`[#${t.key}] Overdue: ${t.title}`]);
    expect(await rowsFor(a.arjun, "OVERDUE_MANAGER")).toEqual([]);
    // A second person is told instead.
    const [admin] = await alertsTo(a.admin);
    expect(admin.subject).toBe(`[#${t.key}] Still overdue after 2 days: ${t.title}`);
    expect(admin.body).toContain("so every Admin is told instead");
  });

  it("keeps the other Managers when the owner is one of several", async () => {
    const { a } = await world();
    const p = providers();
    await forWorkspace(a.admin, db).clients.addManagers(a.acme.id, [a.rahul.membershipId]);
    await task(a, { owner: a.arjun });
    await morning(a, p, FRI);
    await morning(a, p, SAT);
    expect(await alertsTo(a.rahul)).toHaveLength(1);
    expect(await alertsTo(a.arjun)).toHaveLength(1);
    expect(await alertsTo(a.admin)).toEqual([]);
  });

  it("says nobody is assigned when the owner is deactivated, and still tells the Manager", async () => {
    const { a } = await world();
    const p = providers();
    await task(a, { owner: a.neha });
    await db.membership.update({ where: { id: a.neha.membershipId }, data: { deactivatedAt: new Date(FRI.getTime() - DAY_MS) } });
    await morning(a, p, FRI);
    // Stage 1 is skipped silently.
    expect(await alertsTo(a.neha)).toEqual([]);
    expect(await rowsFor(a.neha, "OVERDUE_OWNER")).toEqual([]);

    await morning(a, p, SAT);
    const [mail] = await alertsTo(a.arjun);
    expect(mail.body).toContain("Nobody is assigned to it.");
    expect(mail.body).toContain("Owner alerted: Not applicable");
    expect(await alertsTo(a.neha)).toEqual([]);
  });

  it("tells the manager on the first run for a task that is already 2 days overdue, after the owner", async () => {
    const { a } = await world();
    const p = providers();
    const t = await task(a, { owner: a.neha, due: "2026-12-09" });
    await morning(a, p, FRI);
    const [owner] = await alertsTo(a.neha);
    const [manager] = await alertsTo(a.arjun);
    expect(owner.subject).toBe(`[#${t.key}] Overdue: ${t.title}`);
    expect(owner.body).toContain("(2 days ago)");
    expect(manager.subject).toBe(`[#${t.key}] Still overdue after 2 days: ${t.title}`);
  });
});

describe("stopping and starting again", () => {
  it("stops when the task is completed after the owner alert", async () => {
    const { a } = await world();
    const p = providers();
    const t = await task(a, { owner: a.neha });
    await morning(a, p, FRI);
    await setStatus(a, t.id, "Completed");
    await morning(a, p, SAT);
    expect(await alertsTo(a.neha)).toHaveLength(1);
    expect(await alertsTo(a.arjun)).toEqual([]);
    expect(await rowsFor(a.arjun, "OVERDUE_MANAGER")).toEqual([]);
  });

  it("stops when the task is parked, and never alerts a Done or Parked task at all", async () => {
    const { a } = await world();
    const p = providers();
    const first = await task(a, { owner: a.neha });
    await morning(a, p, FRI);
    await setStatus(a, first.id, "Parked");
    await task(a, { owner: a.neha, status: "Completed" });
    await task(a, { owner: a.neha, status: "Parked" });
    await morning(a, p, SAT);
    // Only the first task was alerted, and only its owner: the other two were never live.
    expect(await alertsTo(a.neha)).toHaveLength(1);
    expect(await alertsTo(a.arjun)).toEqual([]);
    expect(await db.notification.count({ where: { workspaceId: a.admin.workspaceId, event: { in: ["OVERDUE_OWNER", "OVERDUE_MANAGER"] } } })).toBe(1);
  });

  it("stops when the task is re-dated into the future, and a new cycle starts when that date passes", async () => {
    const { a } = await world();
    const p = providers();
    const t = await task(a, { owner: a.neha });
    await morning(a, p, FRI);
    await redate(t.id, "2026-12-16");
    await morning(a, p, SAT);
    await morning(a, p, SUN);
    expect(await alertsTo(a.arjun)).toEqual([]);
    expect(await alertsTo(a.neha)).toHaveLength(1);

    // Wed 16 Dec has passed on Thu 17 Dec: owner again, manager on Fri 18 Dec.
    const THU17 = new Date("2026-12-17T03:00:00Z");
    const FRI18 = new Date("2026-12-18T03:00:00Z");
    await morning(a, p, THU17);
    expect(await alertsTo(a.neha)).toHaveLength(2);
    expect(await alertsTo(a.arjun)).toEqual([]);
    await morning(a, p, FRI18);
    expect(await alertsTo(a.neha)).toHaveLength(2);
    expect(await alertsTo(a.arjun)).toHaveLength(1);
    const keys = (await rowsFor(a.neha, "OVERDUE_OWNER")).map((row) => row.dedupeKey).sort();
    expect(keys).toEqual(
      [
        escalationKey("owner", t.id, new Date("2026-12-10T00:00:00Z")),
        escalationKey("owner", t.id, new Date("2026-12-16T00:00:00Z")),
      ].sort(),
    );
  });

  it("starts a new cycle when re-dated to another date that is also past", async () => {
    const { a } = await world();
    const p = providers();
    const t = await task(a, { owner: a.neha, due: "2026-12-08" });
    await morning(a, p, SAT);
    expect(await alertsTo(a.neha)).toHaveLength(1);
    expect(await alertsTo(a.arjun)).toHaveLength(1);

    await redate(t.id, "2026-12-09");
    await morning(a, p, SUN);
    // Both are alerted once more for the new date, and no more.
    expect(await alertsTo(a.neha)).toHaveLength(2);
    expect(await alertsTo(a.arjun)).toHaveLength(2);
    await morning(a, p, MON);
    await checkAgain(a, MON);
    expect(await alertsTo(a.neha)).toHaveLength(2);
    expect(await alertsTo(a.arjun)).toHaveLength(2);
  });

  it("a task re-dated back to the date it was alerted for is not alerted twice for it", async () => {
    const { a } = await world();
    const p = providers();
    const t = await task(a, { owner: a.neha });
    await morning(a, p, FRI);
    await redate(t.id, "2026-12-30");
    await morning(a, p, SAT);
    await redate(t.id, THU);
    await morning(a, p, SUN);
    // The first owner alert still stands for that date; only the manager is new.
    expect(await alertsTo(a.neha)).toHaveLength(1);
    expect(await alertsTo(a.arjun)).toHaveLength(1);
  });

});

describe("who is never told", () => {
  it("a client user is told nothing, on a task shared with them or any other", async () => {
    const { a } = await world();
    const p = providers();
    const t = await task(a, { owner: a.neha });
    await db.task.update({ where: { id: t.id }, data: { visibility: "SHARED" } });
    await morning(a, p, FRI);
    await morning(a, p, SAT);
    expect(await alertsTo(a.anita)).toEqual([]);
    expect(await db.notification.count({ where: { recipientId: a.anita.membershipId } })).toBe(0);
    // And the pipeline refuses them even if asked.
    const result = await forWorkspace(a.admin, db).transaction((tx) =>
      notify(tx, {
        event: "OVERDUE_OWNER",
        taskId: t.id,
        actorId: null,
        recipientIds: [a.anita.membershipId],
        keyFor: () => `escalate:owner:${t.id}:forced`,
        now: FRI,
      }),
    );
    expect(result).toMatchObject({ stored: 0, skipped: [{ reason: "client" }] });
  });

  it("alerts are not a setting: email and in-app go to someone who turned everything off", async () => {
    const { a } = await world();
    const p = providers();
    for (const event of ["ASSIGNED", "MENTIONED", "APPROVAL_DECIDED"] as const) {
      for (const channel of ["EMAIL", "WHATSAPP", "IN_APP"] as const) {
        await db.notificationPreference.create({
          data: {
            workspaceId: a.admin.workspaceId,
            membershipId: a.neha.membershipId,
            event,
            channel,
            enabled: false,
          },
        });
      }
    }
    await task(a, { owner: a.neha });
    await morning(a, p, FRI);
    expect(await alertsTo(a.neha)).toHaveLength(1);
    const panel = await getPanel(a.neha, FRI, db);
    expect(panel!.items.map((item) => item.detail?.kind)).toContain("overdue");
  });

  it("a Guest who owns the task is alerted about it, with no client name in the bell", async () => {
    const { a } = await world();
    const p = providers();
    await task(a, { owner: a.farah });
    await morning(a, p, FRI);
    expect(await alertsTo(a.farah)).toHaveLength(1);
    const panel = await getPanel(a.farah, FRI, db);
    expect(panel!.items.map((item) => item.detail).find((detail) => detail?.kind === "overdue")).toMatchObject({
      client: null,
      who: null,
      tail: "is overdue",
      wasDue: "Thu 10 Dec",
    });
  });
});

describe("delivery checks again", () => {
  it("skips someone deactivated after the alert was queued", async () => {
    const { a } = await world();
    const p = providers();
    await wantsWhatsApp(a.neha);
    await task(a, { owner: a.neha });
    await seedNotifyTicks(FRI, db);
    await runDueJobs({ now: FRI, handlers: p.handlers, db, dedupePrefix: scoped(a, "notify.tick") });
    await runDueJobs({ now: FRI, handlers: p.handlers, db, dedupePrefix: scoped(a, NOTIFY_ESCALATION_JOB) });
    expect((await alertsTo(a.neha))[0].status).toBe("PENDING");
    expect((await chatsTo(a.neha, "overdue_owner"))[0].status).toBe("PENDING");

    await db.membership.update({ where: { id: a.neha.membershipId }, data: { deactivatedAt: FRI } });
    await deliver(a, p, FRI);
    expect((await alertsTo(a.neha))[0].status).toBe("SKIPPED");
    expect((await chatsTo(a.neha, "overdue_owner"))[0].status).toBe("SKIPPED");
    expect(p.email.sent.filter((m) => m.to === a.neha.email)).toEqual([]);
    expect(p.whatsapp.sent).toEqual([]);
  });

  it("skips a Manager who was taken off the client before delivery", async () => {
    const { a } = await world();
    const p = providers();
    await task(a, { owner: a.neha });
    await morning(a, p, FRI);
    await seedNotifyTicks(SAT, db);
    await runDueJobs({ now: SAT, handlers: p.handlers, db, dedupePrefix: scoped(a, "notify.tick") });
    await runDueJobs({ now: SAT, handlers: p.handlers, db, dedupePrefix: scoped(a, NOTIFY_ESCALATION_JOB) });
    expect((await alertsTo(a.arjun))[0].status).toBe("PENDING");

    await forWorkspace(a.admin, db).clients.removeManagers(a.acme.id, [a.arjun.membershipId]);
    await deliver(a, p, SAT);
    expect((await alertsTo(a.arjun))[0].status).toBe("SKIPPED");
    expect(p.email.sent.filter((m) => m.to === a.arjun.email)).toEqual([]);
  });

  it("WhatsApp goes only to someone with a number and an opt-in; consent withdrawn after queuing ends SKIPPED", async () => {
    const { a } = await world();
    const p = providers();
    await wantsWhatsApp(a.neha);
    await task(a, { owner: a.neha });
    for (const day of [FRI, SAT]) {
      await seedNotifyTicks(day, db);
      await runDueJobs({ now: day, handlers: p.handlers, db, dedupePrefix: scoped(a, "notify.tick") });
      await runDueJobs({ now: day, handlers: p.handlers, db, dedupePrefix: scoped(a, NOTIFY_ESCALATION_JOB) });
    }
    const [chat] = await chatsTo(a.neha, "overdue_owner");
    expect(chat.params).toMatchObject({ name: "Neha", due: "Thu 10 Dec", link: expect.stringContaining("/tasks/T-") });
    // Arjun has no number and no opt-in: no WhatsApp row exists for him at all,
    // although his email is queued.
    expect(await chatsTo(a.arjun, "overdue_manager")).toEqual([]);
    expect(await alertsTo(a.arjun)).toHaveLength(1);

    await db.user.update({ where: { id: a.neha.userId }, data: { whatsappOptOutAt: new Date() } });
    expect(await deliver(a, p, SAT)).toMatchObject({ claimed: 2, done: 2, failed: 0 });
    expect(await chatsTo(a.neha, "overdue_owner")).toEqual([
      expect.objectContaining({ status: "SKIPPED", lastError: "No consent at delivery" }),
    ]);
    expect(p.whatsapp.sent).toEqual([]);
    expect((await alertsTo(a.neha))[0].status).toBe("SENT");
  });

  it("sends the owner's and the manager's WhatsApp messages with their own templates", async () => {
    const { a } = await world();
    const p = providers();
    await wantsWhatsApp(a.neha);
    await wantsWhatsApp(a.arjun);
    const t = await task(a, { owner: a.neha });
    await morning(a, p, FRI);
    await morning(a, p, SAT);
    expect(p.whatsapp.sent.map((m) => m.template).sort()).toEqual(["overdue_manager", "overdue_owner"]);
    const manager = p.whatsapp.sent.find((m) => m.template === "overdue_manager")!;
    expect(manager.params).toMatchObject({
      name: "Arjun",
      key: t.key,
      owner: `owned by Neha ${a.tag}`,
      days: "2",
    });
  });
});

describe("two workspaces", () => {
  it("each workspace's check alerts only its own people and tasks, and each once", async () => {
    const { a, b } = await world();
    const p = providers();
    const mine = await task(a, { owner: a.neha });
    const theirs = await task(b, { owner: b.neha });

    await morning(a, p, FRI);
    // B's check has not run: nothing for B, and nothing of A's reached B.
    expect(await alertsTo(b.neha)).toEqual([]);
    expect(await db.notification.count({ where: { workspaceId: b.admin.workspaceId, event: "OVERDUE_OWNER" } })).toBe(0);

    await morning(b, p, FRI);
    const [forA] = await alertsTo(a.neha);
    const [forB] = await alertsTo(b.neha);
    expect(forA.subject).toContain(mine.title);
    expect(forA.subject).not.toContain(theirs.title);
    expect(forB.subject).toContain(theirs.title);
    expect(forA.workspaceId).toBe(a.admin.workspaceId);
    expect(forB.workspaceId).toBe(b.admin.workspaceId);
    expect(await alertsTo(b.arjun)).toEqual([]);
    expect(await alertsTo(a.arjun)).toEqual([]);
  });
});
