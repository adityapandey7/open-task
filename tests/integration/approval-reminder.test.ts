// S46: the approval reminder and the account manager alert, against a real
// database and a fake clock (the job runner's `now`). The reminder goes once,
// 48 hours after the request, only if the request still waits; it stops for a
// decision, a withdrawal, a replacement and a deactivated recipient; a retry
// or a second runner never sends it twice; and nothing crosses a workspace.
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";
import { resolveApprovalLink } from "../../src/server/auth/approval-links";
import { forWorkspace } from "../../src/server/data";
import { createDbClient } from "../../src/server/db";
import { FakeEmailProvider } from "../../src/server/email";
import { runDueJobs } from "../../src/server/jobs";
import { FakeWhatsAppProvider } from "../../src/server/whatsapp";
import type { WorkActor } from "../../src/server/work/actor";
import {
  approvalReminderHandler,
  getReminder,
  type ReminderDeps,
} from "../../src/server/work/approval-reminder";
import {
  decideApproval,
  getClientApproval,
  sendToClient,
  withdrawApproval,
} from "../../src/server/work/client-approval";
import { getHistory } from "../../src/server/work/history";
import { APPROVAL_REMINDER_JOB, approvalReminderKey } from "../../src/lib/approval-message";
import { askedOn } from "../../src/lib/approval-reminder";
import { workspaceStatuses } from "../../src/server/work/statuses";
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
const ORIGIN = "http://app.example.test";
beforeEach(() => {
  vi.stubEnv("AUTH_SECRET", "s".repeat(40));
  vi.stubEnv("APPROVAL_LINK_SECRET", "");
  vi.stubEnv("AUTH_URL", ORIGIN);
});
afterEach(() => vi.unstubAllEnvs());

type Role = WorkActor["role"];
const PHONE = "+919876543210";
const OPTED_IN = new Date("2026-12-01T00:00:00Z");
const DAY = 86_400_000;
const MINUTE = 60_000;

async function person(
  workspaceId: string,
  role: Role,
  name: string,
  clientId: string | null = null,
): Promise<WorkActor & { userId: string; email: string }> {
  const email = `${randomUUID()}@example.test`;
  const user = await db.user.create({ data: { email, name } });
  const { id } = await db.membership.create({
    data: { workspaceId, userId: user.id, role, clientId },
  });
  return { workspaceId, membershipId: id, role, clientId, userId: user.id, email };
}

const optIn = (userId: string, phone = PHONE) =>
  db.user.update({
    where: { id: userId },
    data: { phone, whatsappOptInAt: OPTED_IN, whatsappOptOutAt: null },
  });

async function build(seeded: { workspaceId: string; membershipId: string; userId: string }) {
  const { workspaceId } = seeded;
  const admin: WorkActor = {
    workspaceId,
    membershipId: seeded.membershipId,
    role: "ADMIN",
  };
  const adminEmail = (await db.user.findUniqueOrThrow({ where: { id: seeded.userId } })).email;
  await db.workspace.update({ where: { id: workspaceId }, data: { name: "Brightlane Studio" } });
  const arjun = await person(workspaceId, "MANAGER", "Arjun Mehta");
  const rahul = await person(workspaceId, "MANAGER", "Rahul Verma");
  const neha = await person(workspaceId, "MEMBER", "Neha Iyer");
  const data = forWorkspace(admin, db);
  const acme = await data.clients.create("Acme Retail");
  await data.clients.addManagers(acme.id, [arjun.membershipId]);
  const northstar = await data.clients.create("Northstar");
  await data.clients.addManagers(northstar.id, [rahul.membershipId]);
  const anita = await person(workspaceId, "CLIENT", "Anita Rao", acme.id);
  const karan = await person(workspaceId, "CLIENT", "Karan Malhotra", acme.id);
  const meera = await person(workspaceId, "CLIENT", "Meera Pillai", acme.id);
  const nina = await person(workspaceId, "CLIENT", "Nina Shah", northstar.id);
  const statuses = await workspaceStatuses(data);
  const id = (name: string) => statuses.find((s) => s.name === name)!.id;
  return { admin, adminEmail, arjun, rahul, neha, acme, northstar, anita, karan, meera, nina, data, id };
}
type World = Awaited<ReturnType<typeof build>>;

async function world() {
  const seeded = await seedTwoWorkspaces(db);
  return { a: await build(seeded.a), b: await build(seeded.b) };
}

let number = 5000;
async function task(w: World, title = "Homepage redesign round 2") {
  const n = ++number;
  const row = await db.task.create({
    data: {
      workspaceId: w.admin.workspaceId,
      number: n,
      title,
      description: "INTERNAL-DESCRIPTION-DETAIL",
      ownerId: w.neha.membershipId,
      assignedById: w.admin.membershipId,
      statusId: w.id("In progress"),
      clientId: w.acme.id,
    },
  });
  const version = await db.deliverable.create({
    data: {
      workspaceId: w.admin.workspaceId,
      taskId: row.id,
      addedById: w.neha.membershipId,
      kind: "FILE",
      fileName: "homepage-round2-v3.pdf",
      storageKey: randomUUID().replaceAll("-", ""),
      size: 1000,
      version: 3,
    },
  });
  await db.comment.create({
    data: {
      workspaceId: w.admin.workspaceId,
      taskId: row.id,
      authorId: w.neha.membershipId,
      body: "INTERNAL-NOTE-ONLY-US",
      visibility: "INTERNAL",
    },
  });
  return { key: `T-${n}`, id: row.id, deliverableId: version.id };
}

function providers() {
  const email = new FakeEmailProvider();
  const whatsapp = new FakeWhatsAppProvider();
  const deps: ReminderDeps = { email: { provider: email }, whatsapp: { provider: whatsapp } };
  return { email, whatsapp, deps };
}

/** Sends the request (the request messages go to a throwaway provider). */
async function request(w: World, title?: string, by: WorkActor = w.admin) {
  const t = await task(w, title);
  const sendDeps = providers().deps;
  const outcome = await sendToClient(by, t.key, t.deliverableId, db, sendDeps);
  expect(outcome.status).toBe("ok");
  const approval = await db.approval.findFirstOrThrow({ where: { taskId: t.id } });
  const job = await db.scheduledJob.findUniqueOrThrow({
    where: { dedupeKey: approvalReminderKey(approval.id) },
  });
  return { ...t, approvalId: approval.id, due: job.runAt, requestedAt: approval.requestedAt };
}
type Sent = Awaited<ReturnType<typeof request>>;

/** Runs this request's reminder job as of `at`. */
function run(t: Sent, at: Date, deps: ReminderDeps) {
  return runDueJobs({
    now: at,
    handlers: { [APPROVAL_REMINDER_JOB]: approvalReminderHandler(deps) },
    db,
    dedupePrefix: approvalReminderKey(t.approvalId),
  });
}

const tokenIn = (text: string) => text.match(/\/approve\/([0-9a-f]{64})/)?.[1];
const remindersOf = (w: World, approvalId: string) =>
  db.approvalMessage.findMany({
    where: { workspaceId: w.admin.workspaceId, approvalId, kind: { in: ["REMINDER", "ALERT"] } },
  });
const historyOf = async (w: World, t: Sent) =>
  (await db.activityEntry.findMany({
    where: { workspaceId: w.admin.workspaceId, entityId: t.id, source: "AUTOMATIC" },
    orderBy: [{ createdAt: "asc" }, { sequence: "asc" }],
  })).map((entry) => ({ field: entry.field, value: JSON.parse(entry.newValue!) as Record<string, unknown> }));

describe("when the reminder goes", () => {
  it("does nothing before it is due, then sends once at the due time and never again", async () => {
    const { a } = await world();
    const t = await request(a);
    const { email, deps } = providers();

    // The job is due 48 hours after the request, and not a minute before.
    expect(Math.abs(t.due.getTime() - t.requestedAt.getTime() - 48 * 3_600_000)).toBeLessThan(5_000);
    const early = await run(t, new Date(t.due.getTime() - MINUTE), deps);
    expect(early.claimed).toBe(0);
    expect(email.sent).toEqual([]);
    expect(await remindersOf(a, t.approvalId)).toEqual([]);

    const onTime = await run(t, t.due, deps);
    expect(onTime).toMatchObject({ claimed: 1, done: 1 });
    expect(email.sent.map((m) => m.to).sort()).toEqual(
      [a.anita, a.karan, a.meera, a.arjun].map((p) => p.email).sort(),
    );

    // Later runs, and a forced re-run, change nothing.
    await run(t, new Date(t.due.getTime() + DAY), deps);
    await db.scheduledJob.updateMany({
      where: { dedupeKey: approvalReminderKey(t.approvalId) },
      data: { status: "PENDING", attempts: 0 },
    });
    await run(t, new Date(t.due.getTime() + 2 * DAY), deps);
    expect(email.sent).toHaveLength(4);
    expect((await remindersOf(a, t.approvalId)).filter((m) => m.kind === "REMINDER")).toHaveLength(3);
  });

  it("emails each active client user their own fresh link, ending 14 days after the request", async () => {
    const { a } = await world();
    const t = await request(a);
    const before = await db.approvalLinkToken.findMany({ where: { approvalId: t.approvalId } });
    expect(before).toHaveLength(3);
    const { email, deps } = providers();
    await run(t, new Date(t.due.getTime() + 5 * MINUTE), deps);

    const toClients = email.sent.filter((m) =>
      [a.anita, a.karan, a.meera].some((p) => p.email === m.to),
    );
    expect(toClients).toHaveLength(3);
    const tokens = toClients.map((m) => tokenIn(m.body));
    expect(new Set(tokens).size).toBe(3);
    const after = await db.approvalLinkToken.findMany({ where: { approvalId: t.approvalId } });
    expect(after).toHaveLength(6);
    const fresh = after.filter((link) => !before.some((old) => old.id === link.id));
    for (const link of fresh) {
      // 14 days after the ORIGINAL request, not 14 days after the reminder.
      expect(link.expiresAt.getTime()).toBe(t.requestedAt.getTime() + 14 * DAY);
    }
    for (const message of toClients) {
      const resolved = await resolveApprovalLink(tokenIn(message.body)!, { db });
      const owner = [a.anita, a.karan, a.meera].find((p) => p.email === message.to)!;
      expect(resolved).toMatchObject({
        status: "valid",
        approvalId: t.approvalId,
        membershipId: owner.membershipId,
      });
      expect(message.subject).toBe(
        'Reminder: version 3 of "Homepage redesign round 2" is waiting for your approval',
      );
      expect(message.body).toContain("homepage-round2-v3.pdf (version 3)");
    }
  });

  it("writes WhatsApp only for opted-in people, with no number in what it keeps", async () => {
    const { a } = await world();
    await optIn(a.anita.userId);
    await optIn(a.karan.userId, "+919812345678");
    await db.user.update({
      where: { id: a.karan.userId },
      data: { whatsappOptOutAt: new Date("2026-12-05T00:00:00Z") },
    });
    const t = await request(a);
    const { whatsapp, deps } = providers();
    await run(t, t.due, deps);

    expect(whatsapp.sent).toHaveLength(1);
    expect(whatsapp.sent[0]).toMatchObject({ to: PHONE, template: "approval_reminder" });
    expect(whatsapp.sent[0].params.link).toMatch(new RegExp(`^${ORIGIN}/approve/[0-9a-f]{64}$`));
    expect(whatsapp.sent[0].params).toMatchObject({
      agency: "Brightlane Studio",
      name: "Anita",
      task: "Homepage redesign round 2",
      version: "3",
      file: "homepage-round2-v3.pdf",
    });
    // Nobody who did not opt in has a record of a WhatsApp message.
    const chats = (await remindersOf(a, t.approvalId)).filter((m) => m.channel === "WHATSAPP");
    expect(chats.map((m) => m.membershipId)).toEqual([a.anita.membershipId]);
    const stored = await db.outboundWhatsApp.findMany({
      where: { workspaceId: a.admin.workspaceId, template: "approval_reminder" },
    });
    expect(JSON.stringify(stored)).not.toContain("9876543210");
  });

  it("sends nothing internal to the client, and no token or number to the manager", async () => {
    const { a } = await world();
    await optIn(a.anita.userId);
    const t = await request(a);
    const { email, whatsapp, deps } = providers();
    await run(t, t.due, deps);

    const toClients = email.sent.filter((m) => m.to !== a.arjun.email);
    const everything = [
      ...toClients.flatMap((m) => [m.subject, m.body]),
      ...whatsapp.sent.map((m) => JSON.stringify(m.params)),
    ].join("\n");
    for (const secret of [
      "INTERNAL-DESCRIPTION-DETAIL",
      "INTERNAL-NOTE-ONLY-US",
      "Neha",
      "Arjun",
      "Rahul",
      "Northstar",
      "In progress",
      "9876543210",
      a.neha.email,
      a.arjun.email,
      a.adminEmail,
    ]) {
      expect(everything, secret).not.toContain(secret);
    }
    const alerts = email.sent.filter((m) => m.to === a.arjun.email);
    expect(alerts).toHaveLength(1);
    const [alert] = alerts;
    expect(alert.subject).toBe("No reply yet: Acme Retail has not decided " + t.key + " (waiting 2 days)");
    expect(alert.body).toContain(`${ORIGIN}/tasks/${t.key}`);
    expect(alert.body).toContain("Anita Rao, Karan Malhotra and Meera Pillai");
    expect(alert.body).not.toContain("/approve/");
    expect(alert.body).not.toMatch(/[0-9a-f]{64}/);
    expect(alert.body).not.toContain("9876543210");
    // The alert is email only: nobody on the team is messaged on WhatsApp.
    expect(whatsapp.sent).toHaveLength(1);
  });
});

describe("who is alerted", () => {
  it("is every active Manager assigned to the client, and not another client's", async () => {
    const { a } = await world();
    const second = await person(a.admin.workspaceId, "MANAGER", "Zoya Khan");
    await a.data.clients.addManagers(a.acme.id, [second.membershipId]);
    const t = await request(a);
    const { email, deps } = providers();
    await run(t, t.due, deps);
    const alerted = (await remindersOf(a, t.approvalId)).filter((m) => m.kind === "ALERT");
    expect(alerted.map((m) => m.membershipId).sort()).toEqual(
      [a.arjun.membershipId, second.membershipId].sort(),
    );
    const mails = email.sent.map((m) => m.to);
    expect(mails).toContain(a.arjun.email);
    expect(mails).toContain(second.email);
    expect(mails).not.toContain(a.rahul.email);
    expect(mails).not.toContain(a.adminEmail);
  });

  it("is the Admin when no active Manager is assigned", async () => {
    const { a } = await world();
    await a.data.clients.removeManagers(a.acme.id, [a.arjun.membershipId]);
    const t = await request(a);
    const { email, deps } = providers();
    await run(t, t.due, deps);
    const [alert] = email.sent.filter((m) => m.to === a.adminEmail);
    expect(alert.body).toContain("no Manager is assigned to Acme Retail, so every Admin is told instead");
    expect(email.sent.map((m) => m.to)).not.toContain(a.arjun.email);
    const history = await historyOf(a, t);
    expect(history.find((h) => h.field === "reminder-alert")?.value).toMatchObject({
      k: "sent",
      ids: [a.admin.membershipId],
      company: "Acme Retail",
    });
  });

  it("is the Admin when the assigned Manager has been deactivated", async () => {
    const { a } = await world();
    const t = await request(a);
    await db.membership.update({
      where: { id: a.arjun.membershipId },
      data: { deactivatedAt: new Date() },
    });
    const { email, deps } = providers();
    await run(t, t.due, deps);
    expect(email.sent.map((m) => m.to)).toContain(a.adminEmail);
    expect(email.sent.map((m) => m.to)).not.toContain(a.arjun.email);
  });
});

describe("when it stops", () => {
  async function stopped(w: World, t: Sent, deps: ReminderDeps) {
    const outcome = await run(t, t.due, deps);
    expect(outcome).toMatchObject({ claimed: 1, done: 1 });
    expect(await remindersOf(w, t.approvalId)).toEqual([]);
    expect(await historyOf(w, t)).toEqual([]);
    expect(
      (await db.approval.findUniqueOrThrow({ where: { id: t.approvalId } })).reminderHandledAt,
    ).toBeNull();
    // Nothing queued past the request's own messages.
    expect(
      await db.outboundEmail.count({
        where: { workspaceId: w.admin.workspaceId, subject: { startsWith: "Reminder:" } },
      }),
    ).toBe(0);
  }

  it("sends nothing when the request was decided first", async () => {
    const { a } = await world();
    const t = await request(a);
    const decided = await decideApproval(a.admin, t.key, t.approvalId, { decision: "approve" }, db);
    expect(decided.status).toBe("ok");
    const { email, whatsapp, deps } = providers();
    await stopped(a, t, deps);
    expect(email.sent).toEqual([]);
    expect(whatsapp.sent).toEqual([]);
  });

  it("sends nothing when the request was withdrawn first", async () => {
    const { a } = await world();
    const t = await request(a);
    expect((await withdrawApproval(a.admin, t.key, t.approvalId, db)).status).toBe("ok");
    const { email, deps } = providers();
    await stopped(a, t, deps);
    expect(email.sent).toEqual([]);
  });

  it("sends nothing when a newer version replaced the request", async () => {
    const { a } = await world();
    const t = await request(a);
    await db.approval.update({
      where: { id: t.approvalId },
      data: { status: "SUPERSEDED", supersededByVersion: 4 },
    });
    const { email, deps } = providers();
    await stopped(a, t, deps);
    expect(email.sent).toEqual([]);
  });

  it("skips someone deactivated, says so in the History, and reminds the others", async () => {
    const { a } = await world();
    const t = await request(a);
    await db.membership.update({
      where: { id: a.meera.membershipId },
      data: { deactivatedAt: new Date() },
    });
    const { email, deps } = providers();
    await run(t, t.due, deps);
    expect(email.sent.map((m) => m.to)).not.toContain(a.meera.email);
    expect(email.sent.map((m) => m.to)).toEqual(
      expect.arrayContaining([a.anita.email, a.karan.email, a.arjun.email]),
    );
    const messages = await remindersOf(a, t.approvalId);
    const skipped = messages.find((m) => m.membershipId === a.meera.membershipId)!;
    expect(skipped).toMatchObject({ skippedReason: "deactivated", outboxId: null, kind: "REMINDER" });
    const history = await historyOf(a, t);
    expect(history.map((h) => h.value.k)).toEqual(["skipped", "sent", "sent"]);
    expect(history[0].value).toMatchObject({ id: a.meera.membershipId });
    expect(history[1].value).toMatchObject({
      email: [a.anita.membershipId, a.karan.membershipId],
    });
    // Her old link was revoked when she was removed, and no new one was made.
    const tokens = await db.approvalLinkToken.count({
      where: { approvalId: t.approvalId, membershipId: a.meera.membershipId },
    });
    expect(tokens).toBe(1);
  });

  it("sends nothing and alerts nobody when no active client user is left", async () => {
    const { a } = await world();
    const t = await request(a);
    await db.membership.updateMany({
      where: { workspaceId: a.admin.workspaceId, clientId: a.acme.id },
      data: { deactivatedAt: new Date() },
    });
    const { email, whatsapp, deps } = providers();
    const outcome = await run(t, t.due, deps);
    expect(outcome).toMatchObject({ claimed: 1, done: 1 });
    expect(email.sent).toEqual([]);
    expect(whatsapp.sent).toEqual([]);
    expect(await remindersOf(a, t.approvalId)).toEqual([]);
    expect(await historyOf(a, t)).toEqual([
      { field: "reminder", value: { k: "none", company: "Acme Retail" } },
    ]);
    // Run again: still one row, still nothing sent.
    await db.scheduledJob.updateMany({
      where: { dedupeKey: approvalReminderKey(t.approvalId) },
      data: { status: "PENDING", attempts: 0 },
    });
    await run(t, new Date(t.due.getTime() + DAY), deps);
    expect(await historyOf(a, t)).toHaveLength(1);
    expect(email.sent).toEqual([]);
  });

  it("sends nothing and alerts nobody when the task is no longer shared", async () => {
    const { a } = await world();
    const t = await request(a);
    await db.task.update({ where: { id: t.id }, data: { visibility: "INTERNAL" } });
    const { email, deps } = providers();
    await run(t, t.due, deps);
    expect(email.sent).toEqual([]);
    expect(await remindersOf(a, t.approvalId)).toEqual([]);
    expect((await historyOf(a, t)).map((h) => h.value.k)).toEqual(["none"]);
  });
});

/** An email provider whose mailboxes can be made to bounce, and that remembers. */
function mailbox() {
  const sent: string[] = [];
  const bouncing = new Set<string>();
  const deps: ReminderDeps = {
    email: {
      provider: {
        send: async ({ to }) => {
          if (bouncing.has(to)) throw new Error("Mailbox not accepting mail");
          sent.push(to);
        },
      },
    },
  };
  return { sent, bouncing, deps };
}

describe("a delivery that fails", () => {
  it("is retried by itself, and the ones already reached are not sent a second reminder", async () => {
    const { a } = await world();
    const t = await request(a);
    // The request message to Karan already went; only the reminder to him bounces.
    const { sent, bouncing, deps: bad } = mailbox();
    bouncing.add(a.karan.email);

    const first = await run(t, t.due, bad);
    expect(first).toMatchObject({ claimed: 1, retried: 1, done: 0 });
    expect([...sent].sort()).toEqual([a.anita.email, a.meera.email, a.arjun.email].sort());
    let history = await historyOf(a, t);
    expect(history.map((h) => [h.field, h.value.k])).toEqual([
      ["reminder", "sent"],
      ["reminder", "failed"],
      ["reminder-alert", "sent"],
    ]);
    expect(history[1].value).toMatchObject({ id: a.karan.membershipId, attempt: 1, final: false });
    const view = await getReminder(a.admin, t.key, db);
    const retryingRow = view!.groups[0].rows.find((r) => r.name === "Karan Malhotra")!;
    expect(retryingRow).toMatchObject({ label: "Failed, retrying", tone: "warn" });
    expect(retryingRow.detail).toContain("Attempt 1 of 5, next try about");

    // Inside the backoff nothing runs; after it, Karan fails again and nobody
    // else is sent anything.
    expect((await run(t, new Date(t.due.getTime() + 30_000), bad)).claimed).toBe(0);
    const second = await run(t, new Date(t.due.getTime() + 2 * MINUTE), bad);
    expect(second).toMatchObject({ claimed: 1, retried: 1 });
    expect(sent).toHaveLength(3);

    // His mailbox is fixed: only his reminder goes, once.
    bouncing.clear();
    const third = await run(t, new Date(t.due.getTime() + 10 * MINUTE), bad);
    expect(third).toMatchObject({ claimed: 1, done: 1 });
    expect(sent.filter((to) => to === a.karan.email)).toHaveLength(1);
    expect(sent).toHaveLength(4);
    history = await historyOf(a, t);
    // One "sent" row for the first three, one failure row per attempt, and one
    // for Karan once he was reached; never a second row for the same outcome.
    expect(history.filter((h) => h.value.k === "failed")).toHaveLength(2);
    expect(history.filter((h) => h.field === "reminder" && h.value.k === "sent")).toHaveLength(2);
    expect(history.filter((h) => h.field === "reminder-alert")).toHaveLength(1);

    // A later run changes nothing.
    await db.scheduledJob.updateMany({
      where: { dedupeKey: approvalReminderKey(t.approvalId) },
      data: { status: "PENDING", attempts: 0 },
    });
    await run(t, new Date(t.due.getTime() + DAY), bad);
    expect(sent).toHaveLength(4);
    expect(await historyOf(a, t)).toHaveLength(history.length);
  });

  it("gives up after five attempts, says so, and writes no second reminder", async () => {
    const { a } = await world();
    const t = await request(a);
    const { sent, bouncing, deps } = mailbox();
    bouncing.add(a.karan.email);
    let at = t.due;
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      await run(t, at, deps);
      at = new Date(at.getTime() + 2 ** attempt * MINUTE + MINUTE);
    }
    const job = await db.scheduledJob.findUniqueOrThrow({
      where: { dedupeKey: approvalReminderKey(t.approvalId) },
    });
    expect(job).toMatchObject({ status: "FAILED", attempts: 5 });
    // The others got exactly one each.
    expect(sent.filter((to) => to === a.anita.email)).toHaveLength(1);
    const failures = (await historyOf(a, t)).filter((h) => h.value.k === "failed");
    expect(failures).toHaveLength(5);
    expect(failures.at(-1)!.value).toMatchObject({ attempt: 5, final: true });
    const view = await getReminder(a.admin, t.key, db);
    const row = view!.groups[0].rows.find((r) => r.name === "Karan Malhotra")!;
    expect(row).toMatchObject({ label: "Not delivered", tone: "bad" });
    expect(view!.foot[0].words.map((w) => (typeof w === "string" ? w : w.strong)).join("")).toContain(
      "No more attempts.",
    );
  });
});

describe("two runners", () => {
  it("send the reminder once when they run at the same moment", async () => {
    const { a } = await world();
    const t = await request(a);
    const { email, deps } = providers();
    const [one, two] = await Promise.all([run(t, t.due, deps), run(t, t.due, deps)]);
    expect(one.claimed + two.claimed).toBe(1);
    expect(email.sent).toHaveLength(4);
  });

  it("send it once even when both handlers run for the same job", async () => {
    const { a } = await world();
    const t = await request(a);
    const { email, deps } = providers();
    const job = await db.scheduledJob.findUniqueOrThrow({
      where: { dedupeKey: approvalReminderKey(t.approvalId) },
    });
    const handler = approvalReminderHandler(deps);
    const results = await Promise.allSettled([
      handler({ ...job, attempts: 1 }, { now: t.due, db }),
      handler({ ...job, attempts: 1 }, { now: t.due, db }),
      handler({ ...job, attempts: 1 }, { now: t.due, db }),
    ]);
    expect(results.every((r) => r.status === "fulfilled")).toBe(true);
    expect(email.sent).toHaveLength(4);
    expect((await remindersOf(a, t.approvalId)).filter((m) => m.kind === "REMINDER")).toHaveLength(3);
    // Three runners may split the History between them: one that sees some
    // messages as SENT while another is still sending the rest writes its own
    // line. What must hold is that each person is told of once, never twice
    // (S123: the line count alone made this test fail under load).
    const told = (await historyOf(a, t))
      .filter((h) => h.field === "reminder" && h.value.k === "sent")
      .flatMap((h) => h.value.email as string[]);
    expect(told).toHaveLength(3);
    expect(new Set(told).size).toBe(3);
  });
});

describe("workspaces", () => {
  it("never reach across: each reminder goes to its own workspace only", async () => {
    const { a, b } = await world();
    const ta = await request(a);
    const tb = await request(b);
    const { email, deps } = providers();
    const at = new Date(Math.max(ta.due.getTime(), tb.due.getTime()));
    expect((await run(ta, at, deps)).done).toBe(1);
    expect((await run(tb, at, deps)).done).toBe(1);
    const toA = [a.anita, a.karan, a.meera, a.arjun].map((p) => p.email);
    const toB = [b.anita, b.karan, b.meera, b.arjun].map((p) => p.email);
    expect(email.sent.map((m) => m.to).sort()).toEqual([...toA, ...toB].sort());
    expect(await remindersOf(a, tb.approvalId)).toEqual([]);
    expect(await remindersOf(b, ta.approvalId)).toEqual([]);
  });

  it("refuses a job that names another workspace's request", async () => {
    const { a, b } = await world();
    const t = await request(a);
    const { email, deps } = providers();
    // A job of workspace B that points at A's approval.
    const forged = await db.scheduledJob.create({
      data: {
        kind: APPROVAL_REMINDER_JOB,
        dedupeKey: `approval-reminder:forged-${randomUUID()}`,
        payload: { approvalId: t.approvalId },
        runAt: t.due,
        workspaceId: b.admin.workspaceId,
      },
    });
    const outcome = await runDueJobs({
      now: t.due,
      handlers: { [APPROVAL_REMINDER_JOB]: approvalReminderHandler(deps) },
      db,
      dedupePrefix: forged.dedupeKey,
    });
    expect(outcome).toMatchObject({ claimed: 1, done: 1 });
    expect(email.sent).toEqual([]);
    expect(await remindersOf(a, t.approvalId)).toEqual([]);
    expect((await db.approval.findUniqueOrThrow({ where: { id: t.approvalId } })).reminderHandledAt).toBeNull();
    expect(await db.activityEntry.count({ where: { source: "AUTOMATIC" , workspaceId: b.admin.workspaceId } })).toBe(0);
  });

  it("finishes a job with no approval named, rather than retrying it for ever", async () => {
    const { a } = await world();
    const { deps } = providers();
    const bare = await db.scheduledJob.create({
      data: {
        kind: APPROVAL_REMINDER_JOB,
        dedupeKey: `approval-reminder:bare-${randomUUID()}`,
        payload: {},
        runAt: new Date(),
        workspaceId: a.admin.workspaceId,
      },
    });
    const outcome = await runDueJobs({
      now: new Date(Date.now() + 1000),
      handlers: { [APPROVAL_REMINDER_JOB]: approvalReminderHandler(deps) },
      db,
      dedupePrefix: bare.dedupeKey,
    });
    expect(outcome).toMatchObject({ claimed: 1, done: 1 });
  });
});

describe("what the staff see", () => {
  it("says when the reminder is planned, then what was sent, in the panel and the History", async () => {
    const { a } = await world();
    await optIn(a.anita.userId);
    const t = await request(a);
    const { deps } = providers();
    const words = (lines: { words: (string | { strong: string })[] }[]) =>
      lines.map((l) => l.words.map((w) => (typeof w === "string" ? w : w.strong)).join(""));

    const planned = await getReminder(a.arjun, t.key, db);
    expect(words(planned!.lead)).toEqual([
      `One reminder is planned for ${askedOn(t.due)}, 2 days after the request, if nobody has decided by then.`,
      "It goes to every active client user at Acme Retail. Arjun Mehta, the assigned Manager, is alerted by email at the same time.",
    ]);
    expect(planned!.groups).toEqual([]);

    await run(t, t.due, deps);
    const sent = await getReminder(a.arjun, t.key, db);
    expect(sent!.groups.map((g) => g.title)).toEqual(["Client users", "Account manager (email only)"]);
    const clientRows = sent!.groups[0].rows;
    expect(clientRows.map((r) => [r.name, r.label])).toEqual([
      ["Anita Rao", "Sent"],
      ["Anita Rao", "Sent"],
      ["Karan Malhotra", "Sent"],
      ["Meera Pillai", "Sent"],
    ]);
    expect(clientRows[0].detail).toMatch(/^Email, \w{3} \d+ \w{3} \d\d:\d\d$/);
    expect(clientRows[1].detail).toMatch(/^WhatsApp, /);
    expect(sent!.groups[1].rows[0]).toMatchObject({ name: "Arjun Mehta", label: "Sent" });
    expect(sent!.groups[1].rows[0].detail).toMatch(/^Manager, /);
    expect(words(sent!.foot)).toEqual(["No more reminders will be sent."]);
    // Never a number, an address or the opt-in as such.
    expect(JSON.stringify(sent)).not.toContain("9876543210");
    expect(JSON.stringify(sent)).not.toContain("@example.test");

    const page = await getHistory(a.arjun, t.key, undefined, db);
    const lines = page!.entries.slice(0, 2).map((entry) => ({
      automatic: entry.automatic,
      source: entry.source,
      text: entry.what.map((w) => (typeof w === "string" ? w : w.strong)).join(""),
    }));
    expect(lines).toEqual([
      { automatic: true, source: "automatic reminder", text: "Account manager alerted: Arjun Mehta, by email" },
      {
        automatic: true,
        source: "automatic reminder",
        text: "Reminder sent to Anita Rao, Karan Malhotra and Meera Pillai by email, and to Anita Rao on WhatsApp",
      },
    ]);
  });

  it("says why none was sent for a request decided or withdrawn first", async () => {
    const { a } = await world();
    const decided = await request(a);
    await decideApproval(a.admin, decided.key, decided.approvalId, { decision: "approve" }, db);
    const view = await getReminder(a.admin, decided.key, db);
    expect(view!.lead[0].words).toEqual(["No reminder was sent: the request was decided before it was due."]);

    const withdrawn = await request(a);
    await withdrawApproval(a.admin, withdrawn.key, withdrawn.approvalId, db);
    const closed = await getReminder(a.admin, withdrawn.key, db);
    expect(closed!.lead[0].words).toEqual(["No reminder was sent: the request was withdrawn."]);
    const panel = await getClientApproval(a.admin, withdrawn.key, db);
    expect(panel).toMatchObject({ reminder: true, closed: { kind: "withdrawn", version: 3 } });
    expect(panel!.closed!.status).toMatch(/^Withdrawn by .+ on \w{3} \d+ \w{3}$/);

    // The day is the request's own; without the History entry only the name goes.
    await db.approval.update({
      where: { id: withdrawn.approvalId },
      data: { settledAt: new Date("2026-12-10T07:30:00Z") },
    });
    expect((await getClientApproval(a.admin, withdrawn.key, db))!.closed!.status).toMatch(
      /^Withdrawn by .+ on Thu 10 Dec$/,
    );
    const unnamed = await request(a);
    await db.approval.update({
      where: { id: unnamed.approvalId },
      data: { status: "SUPERSEDED", settledAt: new Date("2026-12-10T07:30:00Z") },
    });
    expect((await getClientApproval(a.admin, unnamed.key, db))!.closed!.status).toBe(
      "Withdrawn on Thu 10 Dec",
    );

    const replaced = await request(a);
    await db.approval.update({
      where: { id: replaced.approvalId },
      data: {
        status: "SUPERSEDED",
        supersededByVersion: 4,
        settledAt: new Date("2026-12-10T10:15:00Z"),
      },
    });
    const note = await getReminder(a.admin, replaced.key, db);
    expect(note!.lead[0].words).toEqual([
      "No reminder was sent for version 3: it was replaced by version 4.",
    ]);
    expect(await getClientApproval(a.admin, replaced.key, db)).toMatchObject({
      closed: { kind: "replaced", status: "Replaced by version 4 on Thu 10 Dec" },
    });
  });

  it("is for an Admin or the client's Manager only, and not for a request without messages", async () => {
    const { a } = await world();
    const t = await request(a);
    expect(await getReminder(a.neha, t.key, db)).toBeNull();
    expect(await getReminder(a.rahul, t.key, db)).toBeNull();
    expect(await getReminder(a.anita, t.key, db)).toBeNull();
    expect(await getReminder(a.arjun, t.key, db)).not.toBeNull();

    const old = await task(a, "Sent before messages existed");
    await db.deliverable.update({ where: { id: old.deliverableId }, data: { sharedAt: new Date() } });
    await db.approval.create({
      data: {
        workspaceId: a.admin.workspaceId,
        taskId: old.id,
        deliverableId: old.deliverableId,
        requestedById: a.arjun.membershipId,
      },
    });
    expect(await getReminder(a.admin, old.key, db)).toBeNull();
    expect(await getClientApproval(a.admin, old.key, db)).toMatchObject({ reminder: false });
  });
});
