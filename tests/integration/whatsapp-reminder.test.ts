// E10 S87: the WhatsApp due-date reminder against a real database. One message
// per task, from 08:00 workspace time, to the owner who has WhatsApp on AND ticked
// "Due-date reminder"; nothing for anyone else; once only however often the job
// runs; consent and the task's state checked again at delivery. Fake providers
// only. Every assertion is about rows this test made.
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import {
  NOTIFY_REMINDER_JOB,
  NOTIFY_REMINDER_SEND_JOB,
} from "../../src/lib/reminder-message";
import { forWorkspace } from "../../src/server/data";
import { createDbClient } from "../../src/server/db";
import { FakeEmailProvider } from "../../src/server/email";
import { runDueJobs } from "../../src/server/jobs";
import { jobHandlers } from "../../src/server/jobs/handlers";
import { seedNotifyTicks } from "../../src/server/jobs/notify-tick";
import { FakeWhatsAppProvider } from "../../src/server/whatsapp";
import type { WorkActor } from "../../src/server/work/actor";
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
/** Tuesday 22 Dec 2026, 08:30 India time: the day's reminders are due. */
const NOW = new Date("2026-12-22T03:00:00Z");
const TODAY = "2026-12-22";
const TOMORROW = "2026-12-23";

type Person = WorkActor & { email: string; userId: string; name: string };

async function person(
  workspaceId: string,
  role: WorkActor["role"],
  name: string,
  clientId: string | null = null,
): Promise<Person> {
  const email = `${hex()}@example.test`;
  const user = await db.user.create({ data: { email, name } });
  const { id } = await db.membership.create({
    data: { workspaceId, userId: user.id, role, clientId },
  });
  return { workspaceId, membershipId: id, role, clientId, email, userId: user.id, name };
}

async function build(seeded: { workspaceId: string; membershipId: string }) {
  const { workspaceId } = seeded;
  const tag = hex();
  const admin: WorkActor = { ...seeded, role: "ADMIN" };
  const priya = await person(workspaceId, "MANAGER", `Priya ${tag}`);
  const neha = await person(workspaceId, "MEMBER", `Neha ${tag}`);
  const data = forWorkspace(admin, db);
  const acme = await data.clients.create(`Acme ${tag}`);
  await data.clients.addManagers(acme.id, [priya.membershipId]);
  const anita = await person(workspaceId, "CLIENT", `Anita ${tag}`, acme.id);
  const statuses = await workspaceStatuses(data);
  return { admin, priya, neha, acme, anita, data, tag, statuses };
}
type World = Awaited<ReturnType<typeof build>>;

async function world() {
  const seeded = await seedTwoWorkspaces(db);
  return { a: await build(seeded.a), b: await build(seeded.b) };
}

async function task(
  w: World,
  options: { owner: WorkActor; due?: string; status?: string; client?: boolean; title?: string },
) {
  const title = options.title ?? `Task ${hex()}`;
  const made = await createTask(
    w.admin,
    {
      title,
      description: "",
      clientId: options.client === false ? "" : w.acme.id,
      projectId: "",
      ownerId: options.owner.membershipId,
      statusId: "",
      priority: "MEDIUM",
      startDate: "",
      dueDate: options.due ?? TODAY,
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
  return { key: made.key, title, number: Number(made.key.slice(2)) };
}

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

/** What the scheduler does at `now`: the tick schedules the day's reminder job and it runs. */
async function morning(w: World, p: Providers, now = NOW) {
  await seedNotifyTicks(now, db);
  const prefix = (kind: string) => `${kind}:${w.admin.workspaceId}:`;
  await runDueJobs({ now, handlers: p.handlers, db, dedupePrefix: prefix("notify.tick") });
  return runDueJobs({ now, handlers: p.handlers, db, dedupePrefix: prefix(NOTIFY_REMINDER_JOB) });
}

/** Delivers one person's queued reminders, as the scheduler would. */
const send = (who: Pick<WorkActor, "membershipId">, p: Providers, now = NOW) =>
  runDueJobs({
    now: new Date(now.getTime() + 60_000),
    handlers: p.handlers,
    db,
    dedupePrefix: `reminder:${who.membershipId}:`,
  });

const reminders = (who: Person) =>
  db.outboundWhatsApp.findMany({
    where: { workspaceId: who.workspaceId, userId: who.userId, template: "task_due_reminder" },
    orderBy: { createdAt: "asc" },
  });

/** Opts the person in to WhatsApp with a number and (unless told not to) ticks the reminder. */
async function wantsReminders(
  who: Person,
  options: { tick?: boolean; eve?: boolean; phone?: string } = {},
) {
  await db.user.update({
    where: { id: who.userId },
    data: {
      phone: options.phone ?? "+919876543210",
      whatsappOptInAt: new Date(Date.now() - DAY_MS),
      whatsappOptOutAt: null,
    },
  });
  const rows = [
    ...(options.tick === false ? [] : [["DUE_REMINDER", true] as const]),
    ...(options.eve ? [["DUE_REMINDER_EVE", true] as const] : []),
  ];
  for (const [event, enabled] of rows) {
    await db.notificationPreference.create({
      data: {
        workspaceId: who.workspaceId,
        membershipId: who.membershipId,
        event,
        channel: "WHATSAPP",
        enabled,
      },
    });
  }
}

describe("the reminder", () => {
  it("sends one message per due task, naming the task and its ID, in task-number order", async () => {
    const { a } = await world();
    const p = providers();
    await wantsReminders(a.neha);
    const first = await task(a, { owner: a.neha, title: "Send revised quote" });
    const second = await task(a, { owner: a.neha, title: "Approve banner copy", client: false });

    expect(await morning(a, p)).toMatchObject({ failed: 0 });
    const rows = await reminders(a.neha);
    expect(rows).toHaveLength(2);
    expect(rows.every((row) => row.status === "PENDING" && row.taskId !== null)).toBe(true);
    expect(rows.map((row) => (row.params as Record<string, string>).key)).toEqual([
      first.key,
      second.key,
    ]);

    expect(await send(a.neha, p)).toMatchObject({ claimed: 1, done: 1, failed: 0 });
    const sent = p.whatsapp.sent.filter((m) => m.template === "task_due_reminder");
    expect(sent).toHaveLength(2);
    expect(sent[0].params).toMatchObject({
      name: a.neha.name.split(" ")[0],
      key: first.key,
      title: "Send revised quote",
      client: expect.stringContaining("Acme"),
      due: "today, Tue 22 Dec",
    });
    expect(sent[0].params.link).toMatch(new RegExp(`/tasks/${first.key}$`));
    // A task with no client is "Internal".
    expect(sent[1].params).toMatchObject({ key: second.key, client: "Internal" });

    // The provider's message id is kept against the task, so a quoted reply names it.
    const after = await reminders(a.neha);
    expect(after.every((row) => row.status === "SENT")).toBe(true);
    expect(after.every((row) => /^wamid\./.test(row.providerMessageId ?? ""))).toBe(true);
    expect(new Set(after.map((row) => row.providerMessageId)).size).toBe(2);
    const numbers = await db.task.findMany({
      where: { id: { in: after.map((row) => row.taskId!) } },
      orderBy: { number: "asc" },
      select: { number: true },
    });
    expect(numbers.map((n) => n.number)).toEqual([first.number, second.number]);
  });

  it("sends at most five a person a morning, the lowest task numbers first", async () => {
    const { a } = await world();
    const p = providers();
    await wantsReminders(a.neha);
    const made = [];
    for (let i = 0; i < 7; i++) made.push(await task(a, { owner: a.neha }));

    await morning(a, p);
    const rows = await reminders(a.neha);
    expect(rows.map((row) => (row.params as Record<string, string>).key)).toEqual(
      made.slice(0, 5).map((t) => t.key),
    );
  });

  it("adds the morning before only when the person chose it", async () => {
    const { a } = await world();
    const p = providers();
    await wantsReminders(a.neha);
    await wantsReminders(a.priya, { eve: true });
    await task(a, { owner: a.neha, due: TOMORROW });
    const eve = await task(a, { owner: a.priya, due: TOMORROW });
    const today = await task(a, { owner: a.priya, due: TODAY });

    await morning(a, p);
    expect(await reminders(a.neha)).toEqual([]);
    const rows = await reminders(a.priya);
    expect(rows.map((row) => (row.params as Record<string, string>).key)).toEqual([
      today.key,
      eve.key,
    ]);
    expect((rows[1].params as Record<string, string>).due).toBe("tomorrow, Wed 23 Dec");
  });

  it("is once only, however often the job runs", async () => {
    const { a } = await world();
    const p = providers();
    await wantsReminders(a.neha);
    await task(a, { owner: a.neha });

    await morning(a, p);
    await morning(a, p);
    // A second job run directly, as a second runner would do.
    const job = await db.scheduledJob.findFirstOrThrow({
      where: { workspaceId: a.admin.workspaceId, kind: NOTIFY_REMINDER_JOB },
    });
    await jobHandlers({}, {})[NOTIFY_REMINDER_JOB]({ ...job, payload: job.payload as never }, {
      now: NOW,
      db,
    } as never);
    expect(await reminders(a.neha)).toHaveLength(1);
    const sends = await db.scheduledJob.findMany({
      where: { kind: NOTIFY_REMINDER_SEND_JOB, dedupeKey: { startsWith: `reminder:${a.neha.membershipId}:` } },
    });
    expect(sends).toHaveLength(1);

    await send(a.neha, p);
    await send(a.neha, p);
    expect(p.whatsapp.sent.filter((m) => m.template === "task_due_reminder")).toHaveLength(1);
  });

  it("follows the due date as it is at the time of the job", async () => {
    const { a } = await world();
    const p = providers();
    await wantsReminders(a.neha);
    const moved = await task(a, { owner: a.neha, due: TODAY });
    await db.task.updateMany({
      where: { workspaceId: a.admin.workspaceId, number: moved.number },
      data: { dueDate: new Date("2026-12-24T00:00:00Z") },
    });
    await morning(a, p);
    expect(await reminders(a.neha)).toEqual([]);
  });
});

describe("who is not reminded", () => {
  it("sends nothing to someone who ticked the box but never turned WhatsApp on", async () => {
    const { a } = await world();
    const p = providers();
    await db.notificationPreference.create({
      data: {
        workspaceId: a.admin.workspaceId,
        membershipId: a.neha.membershipId,
        event: "DUE_REMINDER",
        channel: "WHATSAPP",
        enabled: true,
      },
    });
    await task(a, { owner: a.neha });
    await morning(a, p);
    expect(await reminders(a.neha)).toEqual([]);
  });

  it("sends nothing while WhatsApp is on but the box is not ticked", async () => {
    const { a } = await world();
    const p = providers();
    await wantsReminders(a.priya, { tick: false });
    await task(a, { owner: a.priya });
    await morning(a, p);
    expect(await reminders(a.priya)).toEqual([]);
  });

  it("sends nothing after an opt-out, or once the number is removed", async () => {
    const { a } = await world();
    const p = providers();
    await wantsReminders(a.neha);
    await wantsReminders(a.priya);
    await db.user.update({ where: { id: a.neha.userId }, data: { whatsappOptOutAt: new Date() } });
    await db.user.update({
      where: { id: a.priya.userId },
      data: { phone: null, whatsappOptInAt: null },
    });
    await task(a, { owner: a.neha });
    await task(a, { owner: a.priya });
    await morning(a, p);
    expect(await reminders(a.neha)).toEqual([]);
    expect(await reminders(a.priya)).toEqual([]);
    expect(p.whatsapp.sent).toEqual([]);
  });

  it("sends nothing for a completed, parked or Reported done task, or one with no due date", async () => {
    const { a } = await world();
    const p = providers();
    await wantsReminders(a.neha);
    await task(a, { owner: a.neha, status: "Completed" });
    const flagged = await task(a, { owner: a.neha });
    await db.task.updateMany({
      where: { workspaceId: a.admin.workspaceId, number: flagged.number },
      data: { reportedDoneAt: new Date(), reportedDoneById: a.neha.membershipId },
    });
    await task(a, { owner: a.neha, due: "" });
    const open = await task(a, { owner: a.neha });

    await morning(a, p);
    const rows = await reminders(a.neha);
    expect(rows.map((row) => (row.params as Record<string, string>).key)).toEqual([open.key]);
  });

  it("reminds the owner only: not a follower, and not a Client user", async () => {
    const { a } = await world();
    const p = providers();
    await wantsReminders(a.neha);
    await wantsReminders(a.priya);
    // A Client user with WhatsApp on and the box ticked is still never reminded.
    await wantsReminders(a.anita);
    const mine = await task(a, { owner: a.priya });
    await db.taskWatcher.create({
      data: {
        workspaceId: a.admin.workspaceId,
        taskId: (await db.task.findFirstOrThrow({
          where: { workspaceId: a.admin.workspaceId, number: mine.number },
        })).id,
        membershipId: a.neha.membershipId,
      },
    });
    await morning(a, p);
    expect(await reminders(a.neha)).toEqual([]);
    expect(await reminders(a.anita)).toEqual([]);
    expect(await reminders(a.priya)).toHaveLength(1);
  });

  it("does not remind a deactivated person, and keeps one workspace out of another", async () => {
    const { a, b } = await world();
    const p = providers();
    await wantsReminders(a.neha);
    await wantsReminders(b.neha, { phone: "+919876500001" });
    await task(a, { owner: a.neha });
    await task(b, { owner: b.neha });
    await db.membership.update({
      where: { id: a.neha.membershipId },
      data: { deactivatedAt: new Date() },
    });

    await morning(a, p);
    expect(await reminders(a.neha)).toEqual([]);
    // Running one workspace's morning queues nothing for the other.
    expect(await reminders(b.neha)).toEqual([]);
    await morning(b, p);
    const rows = await reminders(b.neha);
    expect(rows).toHaveLength(1);
    expect(rows[0].workspaceId).toBe(b.admin.workspaceId);
  });
});

describe("at delivery", () => {
  it("sends nothing to someone who opted out after the reminder was queued", async () => {
    const { a } = await world();
    const p = providers();
    await wantsReminders(a.neha);
    await task(a, { owner: a.neha });
    await morning(a, p);
    await db.user.update({ where: { id: a.neha.userId }, data: { whatsappOptOutAt: new Date() } });

    await send(a.neha, p);
    expect(p.whatsapp.sent).toEqual([]);
    expect((await reminders(a.neha))[0].status).toBe("SKIPPED");
  });

  it("skips a task that was completed between the job and the delivery", async () => {
    const { a } = await world();
    const p = providers();
    await wantsReminders(a.neha);
    const finished = await task(a, { owner: a.neha });
    const open = await task(a, { owner: a.neha });
    await morning(a, p);
    await db.task.updateMany({
      where: { workspaceId: a.admin.workspaceId, number: finished.number },
      data: { statusId: a.statuses.find((s) => s.name === "Completed")!.id },
    });

    await send(a.neha, p);
    expect(p.whatsapp.sent.map((m) => m.params.key)).toEqual([open.key]);
  });

  it("retries a message the provider refused, and sends no message twice", async () => {
    const { a } = await world();
    const p = providers();
    await wantsReminders(a.neha);
    await task(a, { owner: a.neha });
    await task(a, { owner: a.neha });
    await morning(a, p);

    p.whatsapp.failWith("down");
    expect(await send(a.neha, p)).toMatchObject({ retried: 1, done: 0 });
    p.whatsapp.recover();
    const later = new Date(NOW.getTime() + 10 * 60_000);
    await runDueJobs({
      now: new Date(later.getTime() + 24 * 60 * 60_000),
      handlers: p.handlers,
      db,
      dedupePrefix: `reminder:${a.neha.membershipId}:`,
    });
    expect(p.whatsapp.sent.filter((m) => m.template === "task_due_reminder")).toHaveLength(2);
    expect((await reminders(a.neha)).every((row) => row.status === "SENT")).toBe(true);
  });
});
