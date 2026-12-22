// E07 S61: the daily digest against a real database. One summary per person and
// day: what is due today, overdue and (Managers, Admins) waiting for review,
// built through My Work's own permitted-task queries; nothing for an empty day, a
// Client or a deactivated person; once only however often or by however many
// runners the job runs; consent and deactivation checked again at delivery.
// Fake providers only. Every assertion is about rows this test made.
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import {
  digestKey,
  NOTIFY_DIGEST_JOB,
  NOTIFY_DIGEST_SEND_JOB,
} from "../../src/lib/notification";
import { forWorkspace } from "../../src/server/data";
import { createDbClient } from "../../src/server/db";
import { FakeEmailProvider } from "../../src/server/email";
import { runDueJobs } from "../../src/server/jobs";
import { jobHandlers } from "../../src/server/jobs/handlers";
import { seedNotifyTicks } from "../../src/server/jobs/notify-tick";
import { notifyDigestHandler } from "../../src/server/notify/digest";
import { FakeWhatsAppProvider } from "../../src/server/whatsapp";
import type { WorkActor } from "../../src/server/work/actor";
import { getPanel, openNotification } from "../../src/server/work/notifications";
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
/** Friday 18 Dec 2026, 08:30 India time: the digest of that day is due. */
const NOW = new Date("2026-12-18T03:00:00Z");
const TODAY = "2026-12-18";
const LATE = "2026-12-15";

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
  const arjun = await person(workspaceId, "MANAGER", `Arjun ${tag}`);
  const neha = await person(workspaceId, "MEMBER", `Neha ${tag}`);
  const ravi = await person(workspaceId, "MEMBER", `Ravi ${tag}`);
  const farah = await person(workspaceId, "GUEST", `Farah ${tag}`);
  const data = forWorkspace(admin, db);
  const acme = await data.clients.create(`Acme ${tag}`);
  const other = await data.clients.create(`Other ${tag}`);
  await data.clients.addManagers(acme.id, [arjun.membershipId]);
  const anita = await person(workspaceId, "CLIENT", `Anita ${tag}`, acme.id);
  const statuses = await workspaceStatuses(data);
  return { admin, arjun, neha, ravi, farah, acme, other, anita, data, tag, statuses };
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
    priority?: "LOW" | "MEDIUM" | "HIGH" | "URGENT";
    client?: "acme" | "other" | "none";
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
      priority: options.priority ?? "MEDIUM",
      startDate: "",
      dueDate: options.due ?? "",
    },
    db,
  );
  if (made.status !== "ok") throw new Error(JSON.stringify(made));
  if (options.status) {
    await db.task.updateMany({
      where: { workspaceId: w.admin.workspaceId, number: Number(made.key.slice(2)) },
      data: { statusId: w.statuses.find((s) => s.name === options.status)!.id },
    });
  }
  return { key: made.key, title };
}

const digestsTo = async (who: Person) =>
  (
    await db.outboundEmail.findMany({
      where: { workspaceId: who.workspaceId, to: who.email },
      orderBy: { createdAt: "asc" },
    })
  ).filter((mail) => mail.subject.startsWith("Your day on"));
const chatsTo = (who: Person) =>
  db.outboundWhatsApp.findMany({
    where: { workspaceId: who.workspaceId, userId: who.userId, template: "daily_digest" },
  });
/** What the bell holds of the summary (S140). */
const entriesOf = (who: Pick<WorkActor, "membershipId">) =>
  db.notification.findMany({
    where: { recipientId: who.membershipId, event: "DAILY_DIGEST" },
  });
const turnOff = (w: World, who: Person, ...channels: ("EMAIL" | "IN_APP")[]) =>
  db.notificationPreference.createMany({
    data: channels.map((channel) => ({
      workspaceId: w.admin.workspaceId,
      membershipId: who.membershipId,
      event: "DAILY_DIGEST" as const,
      channel,
      enabled: false,
    })),
  });
const sendJobs = (who: Pick<WorkActor, "membershipId">) =>
  db.scheduledJob.findMany({
    where: { kind: NOTIFY_DIGEST_SEND_JOB, dedupeKey: { startsWith: `digest:${who.membershipId}:` } },
  });
const digestJob = (w: World, who: Pick<WorkActor, "membershipId">) =>
  db.scheduledJob.findFirstOrThrow({
    where: {
      workspaceId: w.admin.workspaceId,
      kind: NOTIFY_DIGEST_JOB,
      dedupeKey: { contains: `:${who.membershipId}:` },
    },
  });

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

/** What the scheduler does at `now`: the tick schedules the day's digests and they run. */
async function morning(w: World, p: Providers, now = NOW) {
  await seedNotifyTicks(now, db);
  const prefix = (kind: string) => `${kind}:${w.admin.workspaceId}:`;
  await runDueJobs({ now, handlers: p.handlers, db, dedupePrefix: prefix("notify.tick") });
  return runDueJobs({ now, handlers: p.handlers, db, dedupePrefix: prefix(NOTIFY_DIGEST_JOB) });
}

/** Delivers one person's queued digest, as the scheduler would. */
const send = (who: Pick<WorkActor, "membershipId">, p: Providers, now = NOW) =>
  runDueJobs({
    now: new Date(now.getTime() + 60_000),
    handlers: p.handlers,
    db,
    dedupePrefix: `digest:${who.membershipId}:`,
  });

/** Opts the person in to WhatsApp with a number, and ticks it for the digest. */
async function wantsWhatsApp(w: World, who: Person) {
  await db.user.update({
    where: { id: who.userId },
    data: {
      phone: "+919876543210",
      whatsappOptInAt: new Date(Date.now() - DAY_MS),
      whatsappOptOutAt: null,
    },
  });
  await db.notificationPreference.create({
    data: {
      workspaceId: w.admin.workspaceId,
      membershipId: who.membershipId,
      event: "DAILY_DIGEST",
      channel: "WHATSAPP",
      enabled: true,
    },
  });
}

describe("what the digest holds", () => {
  it("lists a Member's tasks due today and overdue, and nothing else", async () => {
    const { a } = await world();
    const p = providers();
    const due = await task(a, { owner: a.neha, due: TODAY, priority: "HIGH" });
    const late = await task(a, { owner: a.neha, due: LATE });
    const later = await task(a, { owner: a.neha, due: "2026-12-19" });
    const undated = await task(a, { owner: a.neha });
    const done = await task(a, { owner: a.neha, due: LATE, status: "Completed" });
    // Under review and owned by someone else: waiting on a Manager, not on her.
    const review = await task(a, { owner: a.ravi, due: LATE, status: "Under review" });

    expect(await morning(a, p)).toMatchObject({ failed: 0 });
    const [mail, ...rest] = await digestsTo(a.neha);
    expect(rest).toEqual([]);
    expect(mail.subject).toBe("Your day on Fri 18 Dec: 1 due today, 1 overdue");
    expect(mail.body).toContain(`${due.key} ${due.title}`);
    expect(mail.body).toContain("High priority");
    expect(mail.body).toContain(`${late.key} ${late.title}`);
    expect(mail.body).toContain("3 days late");
    for (const other of [later, undated, review, done]) {
      expect(mail.body).not.toContain(other.title);
    }
    expect(mail.body).not.toContain("Waiting on you");
    expect(mail.status).toBe("PENDING");
    expect(await chatsTo(a.neha)).toEqual([]);

    // Delivered after the commit, by its own job.
    expect(await send(a.neha, p)).toMatchObject({ claimed: 1, done: 1, failed: 0 });
    expect(p.email.sent.filter((m) => m.to === a.neha.email)).toHaveLength(1);
    expect((await digestsTo(a.neha))[0].status).toBe("SENT");
  });

  it("gives a Manager 'waiting on you' for the clients they manage, and an Admin every client's", async () => {
    const { a } = await world();
    const p = providers();
    const mine = await task(a, { owner: a.neha, status: "Under review", client: "acme" });
    const notMine = await task(a, { owner: a.neha, status: "Under review", client: "other" });
    const own = await task(a, { owner: a.arjun, status: "Under review", client: "acme" });
    const arjunLate = await task(a, { owner: a.arjun, due: LATE, client: "acme" });

    await morning(a, p);
    const [manager] = await digestsTo(a.arjun);
    expect(manager.subject).toBe("Your day on Fri 18 Dec: 1 overdue, 1 waiting on you");
    expect(manager.body).toContain("Waiting on you (1)");
    expect(manager.body).toContain(`${mine.key} ${mine.title}`);
    expect(manager.body).toContain(`${arjunLate.key} ${arjunLate.title}`);
    // Not a client they manage, and not their own task.
    expect(manager.body).not.toContain(notMine.title);
    expect(manager.body).not.toContain(own.title);

    const [admin] = await db.outboundEmail
      .findMany({ where: { workspaceId: a.admin.workspaceId, subject: { startsWith: "Your day on" } } })
      .then((rows) => rows.filter((row) => row.to !== a.arjun.email));
    expect(admin).toBeDefined();
    expect(admin.body).toContain(mine.title);
    expect(admin.body).toContain(notMine.title);
    expect(admin.body).toContain(own.title);
  });

  it("shows a Guest only their own tasks, with no client name", async () => {
    const { a } = await world();
    const p = providers();
    const mine = await task(a, { owner: a.farah, due: TODAY });
    const notMine = await task(a, { owner: a.neha, due: TODAY });
    await morning(a, p);
    const [mail] = await digestsTo(a.farah);
    expect(mail.body).toContain(mine.title);
    expect(mail.body).not.toContain(notMine.title);
    expect(mail.body).not.toContain(a.acme.name);
  });

  it("drops what the person can no longer see: a Manager taken off the client", async () => {
    const { a } = await world();
    const p = providers();
    const kept = await task(a, { owner: a.neha, status: "Under review", client: "acme" });
    await forWorkspace(a.admin, db).clients.removeManagers(a.acme.id, [a.arjun.membershipId]);
    await morning(a, p);
    // Nothing waiting on him any more, and no hint that something was.
    expect(await digestsTo(a.arjun)).toEqual([]);
    expect(await sendJobs(a.arjun)).toEqual([]);
    expect(kept.title).toBeTruthy();
  });
});

describe("when nothing is sent", () => {
  it("an empty day stores and sends nothing, not even a record", async () => {
    const { a } = await world();
    const p = providers();
    await task(a, { owner: a.neha, due: TODAY });
    await morning(a, p);
    for (const quiet of [a.ravi, a.farah, a.arjun]) {
      expect(await digestsTo(quiet)).toEqual([]);
      expect(await chatsTo(quiet)).toEqual([]);
      expect(await sendJobs(quiet)).toEqual([]);
    }
    expect(await digestsTo(a.neha)).toHaveLength(1);
  });

  it("a Client gets no digest, even with Shared work", async () => {
    const { a } = await world();
    const p = providers();
    await task(a, { owner: a.neha, due: TODAY });
    await morning(a, p);
    expect(await db.scheduledJob.count({
      where: { workspaceId: a.admin.workspaceId, kind: NOTIFY_DIGEST_JOB, dedupeKey: { contains: a.anita.membershipId } },
    })).toBe(0);
    // Even a digest job forced for her does nothing.
    const forced = await db.scheduledJob.create({
      data: {
        workspaceId: a.admin.workspaceId,
        kind: NOTIFY_DIGEST_JOB,
        dedupeKey: `forced:${hex()}`,
        runAt: NOW,
        payload: { membershipId: a.anita.membershipId, day: TODAY },
      },
    });
    await notifyDigestHandler()(forced, { now: NOW, db });
    expect(await sendJobs(a.anita)).toEqual([]);
    expect(await digestsTo(a.anita)).toEqual([]);
  });

  it("someone deactivated before the morning is not scheduled and gets nothing", async () => {
    const { a } = await world();
    const p = providers();
    await task(a, { owner: a.neha, due: TODAY });
    await db.membership.update({ where: { id: a.neha.membershipId }, data: { deactivatedAt: new Date(NOW.getTime() - DAY_MS) } });
    await morning(a, p);
    expect(await digestsTo(a.neha)).toEqual([]);
    expect(await sendJobs(a.neha)).toEqual([]);
  });

  it("someone deactivated after it was queued is skipped at delivery", async () => {
    const { a } = await world();
    const p = providers();
    await wantsWhatsApp(a, a.neha);
    await task(a, { owner: a.neha, due: TODAY });
    await morning(a, p);
    expect((await digestsTo(a.neha))[0].status).toBe("PENDING");
    expect((await chatsTo(a.neha))[0].status).toBe("PENDING");

    await db.membership.update({ where: { id: a.neha.membershipId }, data: { deactivatedAt: NOW } });
    expect(await send(a.neha, p)).toMatchObject({ claimed: 1, done: 1, failed: 0 });
    expect((await digestsTo(a.neha))[0].status).toBe("SKIPPED");
    expect((await chatsTo(a.neha))[0].status).toBe("SKIPPED");
    expect(p.email.sent.filter((m) => m.to === a.neha.email)).toEqual([]);
    expect(p.whatsapp.sent).toEqual([]);
  });

  it("a digest run the next day is dropped: it is for its own morning", async () => {
    const { a } = await world();
    const p = providers();
    await task(a, { owner: a.neha, due: TODAY });
    await morning(a, p);
    const friday = await digestJob(a, a.neha);
    // Forget Friday's own digest, then run Friday's job again on Saturday.
    await db.outboundEmail.deleteMany({ where: { workspaceId: a.admin.workspaceId } });
    await db.scheduledJob.deleteMany({
      where: { kind: NOTIFY_DIGEST_SEND_JOB, dedupeKey: { startsWith: `digest:${a.neha.membershipId}:` } },
    });
    await notifyDigestHandler()(friday, { now: new Date("2026-12-19T03:00:00Z"), db });
    expect(await digestsTo(a.neha)).toEqual([]);
    expect(await sendJobs(a.neha)).toEqual([]);
  });
});

describe("once only", () => {
  it("a repeat or a second runner queues and sends one digest", async () => {
    const { a } = await world();
    const p = providers();
    await wantsWhatsApp(a, a.neha);
    await task(a, { owner: a.neha, due: TODAY });
    await morning(a, p);
    const job = await digestJob(a, a.neha);

    // The job again, once more on its own, then twice at the same moment.
    await notifyDigestHandler()(job, { now: NOW, db });
    await Promise.all([
      notifyDigestHandler()(job, { now: NOW, db }),
      notifyDigestHandler()(job, { now: NOW, db }),
    ]);
    // And the tick of the next minute schedules nothing new.
    await morning(a, p, new Date(NOW.getTime() + 60_000));

    expect(await digestsTo(a.neha)).toHaveLength(1);
    expect(await chatsTo(a.neha)).toHaveLength(1);
    const jobs = await sendJobs(a.neha);
    expect(jobs.map((j) => j.dedupeKey)).toEqual([digestKey(a.neha.membershipId, new Date(`${TODAY}T00:00:00Z`))]);

    // Delivering twice sends once.
    await send(a.neha, p);
    await send(a.neha, p);
    await Promise.all([send(a.neha, p), send(a.neha, p)]);
    expect(p.email.sent.filter((m) => m.to === a.neha.email)).toHaveLength(1);
    expect(p.whatsapp.sent).toHaveLength(1);
  });

  it("the next day is a new digest", async () => {
    const { a } = await world();
    const p = providers();
    await task(a, { owner: a.neha, due: LATE });
    await morning(a, p);
    await morning(a, p, new Date("2026-12-19T03:00:00Z"));
    const mails = await digestsTo(a.neha);
    expect(mails.map((m) => m.subject)).toEqual([
      "Your day on Fri 18 Dec: 1 overdue",
      "Your day on Sat 19 Dec: 1 overdue",
    ]);
  });
});

describe("the person's own choice and consent", () => {
  it("sends the counts and a link on WhatsApp for someone who ticked it and opted in", async () => {
    const { a } = await world();
    const p = providers();
    await wantsWhatsApp(a, a.neha);
    const secret = await task(a, { owner: a.neha, due: TODAY, title: `Secret ${hex()}` });
    await task(a, { owner: a.neha, due: LATE });
    await morning(a, p);
    const [chat] = await chatsTo(a.neha);
    expect(chat.params).toMatchObject({
      date: "Fri 18 Dec",
      due: "1",
      overdue: "1",
      waiting: "0",
      link: expect.stringMatching(/\/home$/),
    });
    expect(JSON.stringify(chat.params)).not.toContain(secret.title);
    await send(a.neha, p);
    expect(p.whatsapp.sent).toEqual([
      expect.objectContaining({ to: "+919876543210", template: "daily_digest" }),
    ]);
  });

  it("queues no WhatsApp for someone who ticked it without opting in", async () => {
    const { a } = await world();
    const p = providers();
    await db.notificationPreference.create({
      data: {
        workspaceId: a.admin.workspaceId,
        membershipId: a.neha.membershipId,
        event: "DAILY_DIGEST",
        channel: "WHATSAPP",
        enabled: true,
      },
    });
    await task(a, { owner: a.neha, due: TODAY });
    await morning(a, p);
    expect(await chatsTo(a.neha)).toEqual([]);
    expect(await digestsTo(a.neha)).toHaveLength(1);
  });

  it("consent withdrawn after queuing: WhatsApp ends SKIPPED and the email still goes", async () => {
    const { a } = await world();
    const p = providers();
    await wantsWhatsApp(a, a.neha);
    await task(a, { owner: a.neha, due: TODAY });
    await morning(a, p);
    await db.user.update({ where: { id: a.neha.userId }, data: { whatsappOptOutAt: new Date() } });

    expect(await send(a.neha, p)).toMatchObject({ claimed: 1, done: 1, failed: 0 });
    expect(await chatsTo(a.neha)).toEqual([
      expect.objectContaining({ status: "SKIPPED", lastError: "No consent at delivery" }),
    ]);
    expect(p.whatsapp.sent).toEqual([]);
    expect((await digestsTo(a.neha))[0].status).toBe("SENT");
  });

  it("the digest's email turned off: no email; every channel off: nothing is queued at all", async () => {
    const { a } = await world();
    const p = providers();
    await turnOff(a, a.neha, "EMAIL", "IN_APP");
    await turnOff(a, a.ravi, "EMAIL", "IN_APP");
    await wantsWhatsApp(a, a.neha);
    await task(a, { owner: a.neha, due: TODAY });
    await task(a, { owner: a.ravi, due: TODAY });
    await morning(a, p);
    // Neha: WhatsApp only. Ravi: no channel at all, so no record either.
    expect(await digestsTo(a.neha)).toEqual([]);
    expect(await chatsTo(a.neha)).toHaveLength(1);
    expect(await digestsTo(a.ravi)).toEqual([]);
    expect(await sendJobs(a.ravi)).toEqual([]);
    for (const who of [a.neha, a.ravi]) expect(await entriesOf(who)).toEqual([]);
  });
});

describe("the entry in the bell (S140)", () => {
  it("is stored once, with counts and no title, and opens My Work", async () => {
    const { a } = await world();
    const p = providers();
    const secret = await task(a, { owner: a.neha, due: TODAY, title: `Secret ${hex()}` });
    await task(a, { owner: a.neha, due: LATE });
    await morning(a, p);
    // Another run of the same day, by now with other counts.
    await task(a, { owner: a.neha, due: LATE });
    await notifyDigestHandler()(await digestJob(a, a.neha), { now: NOW, db });

    const stored = await entriesOf(a.neha);
    expect(stored.map((one) => one.dedupeKey)).toEqual([`daily-digest:${TODAY}:1:1:0`]);
    expect(stored[0]).toMatchObject({ taskId: null, actorId: null, readAt: null, createdAt: NOW });

    const panel = (await getPanel(a.neha, NOW, db))!;
    const entry = panel.items.find((item) => item.detail?.kind === "summary")!;
    expect(entry).toMatchObject({
      unread: true,
      detail: {
        title: "Your daily summary",
        href: "/home",
        summary: {
          counts: "1 due today, 1 overdue",
          line: "Fri 18 Dec · counts as at 08:30",
        },
      },
    });
    expect(JSON.stringify(entry)).not.toContain(secret.title);
    expect(await openNotification(a.neha, entry.id, NOW, db)).toEqual({ status: "my-work" });
    expect((await entriesOf(a.neha))[0].readAt).not.toBeNull();
    // Someone else's entry is no entry of theirs.
    expect(await openNotification(a.ravi, entry.id, NOW, db)).toEqual({ status: "no-access" });
  });

  it("is made for someone who chose only the app, and nothing is sent", async () => {
    const { a } = await world();
    const p = providers();
    await turnOff(a, a.neha, "EMAIL");
    await task(a, { owner: a.neha, due: TODAY });
    await morning(a, p);
    await notifyDigestHandler()(await digestJob(a, a.neha), { now: NOW, db });
    expect(await entriesOf(a.neha)).toHaveLength(1);
    expect(await digestsTo(a.neha)).toEqual([]);
    expect(await send(a.neha, p)).toMatchObject({ failed: 0 });
    expect(p.email.sent).toEqual([]);
  });

  it("is not made for someone who turned it off in the app, nor on an empty day", async () => {
    const { a } = await world();
    const p = providers();
    await turnOff(a, a.neha, "IN_APP");
    await task(a, { owner: a.neha, due: TODAY });
    await morning(a, p);
    expect(await digestsTo(a.neha)).toHaveLength(1);
    expect(await entriesOf(a.neha)).toEqual([]);
    expect(await entriesOf(a.ravi)).toEqual([]);
  });

  it("two runs at the same moment make one", async () => {
    const { a } = await world();
    const p = providers();
    await seedNotifyTicks(NOW, db);
    await runDueJobs({
      now: NOW,
      handlers: p.handlers,
      db,
      dedupePrefix: `notify.tick:${a.admin.workspaceId}:`,
    });
    await task(a, { owner: a.neha, due: TODAY });
    const job = await digestJob(a, a.neha);
    await Promise.all(
      Array.from({ length: 4 }, () => notifyDigestHandler()(job, { now: NOW, db })),
    );
    expect(await entriesOf(a.neha)).toHaveLength(1);
  });
});

describe("two workspaces", () => {
  it("each digest holds only its own workspace's tasks, and each is made once", async () => {
    const { a, b } = await world();
    const p = providers();
    const mine = await task(a, { owner: a.neha, due: TODAY });
    const theirs = await task(b, { owner: b.neha, due: TODAY });
    await morning(a, p);
    await morning(b, p);
    const [forA] = await digestsTo(a.neha);
    const [forB] = await digestsTo(b.neha);
    expect(forA.body).toContain(mine.title);
    expect(forA.body).not.toContain(theirs.title);
    expect(forB.body).toContain(theirs.title);
    expect(forB.body).not.toContain(mine.title);
    expect(forA.workspaceId).toBe(a.admin.workspaceId);
    expect(forB.workspaceId).toBe(b.admin.workspaceId);
    // A person of one workspace is never in the other's digest rows.
    expect(await digestsTo(b.ravi)).toEqual([]);
  });
});
