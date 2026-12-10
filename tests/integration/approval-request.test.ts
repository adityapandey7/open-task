// S42: the approval request by email and WhatsApp, against a real database.
// One link per active client user; WhatsApp only for those who opted in; a send
// that rolls back messages nobody; nothing internal in a message; the reminder
// is queued once; Retry never sends twice; and only the people who may send can
// see what was sent or retry it.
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
  getSentMessages,
  retryApprovalMessage,
  type RequestDeps,
} from "../../src/server/work/approval-messages";
import {
  getClientApproval,
  sendToClient,
  withdrawApproval,
} from "../../src/server/work/client-approval";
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

async function build(seeded: { workspaceId: string; membershipId: string }) {
  const { workspaceId } = seeded;
  const admin: WorkActor = { ...seeded, role: "ADMIN" };
  await db.workspace.update({ where: { id: workspaceId }, data: { name: "Brightlane Studio" } });
  const arjun = await person(workspaceId, "MANAGER", "Arjun Mehta");
  const rahul = await person(workspaceId, "MANAGER", "Rahul Verma");
  const neha = await person(workspaceId, "MEMBER", "Neha Iyer");
  const farah = await person(workspaceId, "GUEST", "Farah Khan");
  const data = forWorkspace(admin, db);
  const acme = await data.clients.create("Acme Retail");
  await data.clients.addManagers(acme.id, [arjun.membershipId]);
  const northstar = await data.clients.create("Northstar");
  await data.clients.addManagers(northstar.id, [rahul.membershipId]);
  const anita = await person(workspaceId, "CLIENT", "Anita Rao", acme.id);
  const karan = await person(workspaceId, "CLIENT", "Karan Malhotra", acme.id);
  const nina = await person(workspaceId, "CLIENT", "Nina Shah", northstar.id);
  const statuses = await workspaceStatuses(data);
  const id = (name: string) => statuses.find((s) => s.name === name)!.id;
  return { admin, arjun, rahul, neha, farah, acme, northstar, anita, karan, nina, data, id };
}
type World = Awaited<ReturnType<typeof build>>;

async function world() {
  const seeded = await seedTwoWorkspaces(db);
  return { a: await build(seeded.a), b: await build(seeded.b) };
}

let number = 0;
async function task(w: World, title = "Homepage design, round 2") {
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
      dueDate: new Date("2026-12-31T00:00:00Z"),
    },
  });
  const version = await db.deliverable.create({
    data: {
      workspaceId: w.admin.workspaceId,
      taskId: row.id,
      addedById: w.neha.membershipId,
      kind: "LINK",
      url: `https://example.com/INTERNAL-FILE-${n}`,
      version: 1,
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
  const deps: RequestDeps = {
    email: { provider: email },
    whatsapp: { provider: whatsapp },
  };
  return { email, whatsapp, deps };
}

const tokenIn = (text: string) => text.match(/\/approve\/([0-9a-f]{64})/)?.[1];

async function send(
  w: World,
  t: Awaited<ReturnType<typeof task>>,
  deps: RequestDeps,
  by: WorkActor = w.admin,
) {
  const outcome = await sendToClient(by, t.key, t.deliverableId, db, deps);
  expect(outcome.status).toBe("ok");
  const approval = await db.approval.findFirstOrThrow({
    where: { taskId: t.id, status: "PENDING" },
  });
  return { outcome, approvalId: approval.id };
}

const outboxOf = async (workspaceId: string) => ({
  emails: await db.outboundEmail.findMany({ where: { workspaceId } }),
  whatsapp: await db.outboundWhatsApp.findMany({ where: { workspaceId } }),
  jobs: await db.scheduledJob.findMany({ where: { workspaceId } }),
});

describe("the request message", () => {
  it("makes one link per active client user and emails each, and nobody else", async () => {
    const { a } = await world();
    await db.membership.update({
      where: { id: a.karan.membershipId },
      data: { deactivatedAt: new Date() },
    });
    const dora = await person(a.admin.workspaceId, "CLIENT", "Dora Das", a.acme.id);
    const t = await task(a);
    const { email } = providers();
    const { deps } = { deps: { email: { provider: email } } };
    const { approvalId } = await send(a, t, deps);

    const tokens = await db.approvalLinkToken.findMany({ where: { approvalId } });
    expect(tokens.map((link) => link.membershipId).sort()).toEqual(
      [a.anita.membershipId, dora.membershipId].sort(),
    );
    expect(email.sent.map((m) => m.to).sort()).toEqual([a.anita.email, dora.email].sort());
    // Each message holds its own recipient's working link, in the path.
    for (const message of email.sent) {
      const token = tokenIn(message.body)!;
      expect(token).toBeDefined();
      expect(message.body).toContain(`${ORIGIN}/approve/${token}`);
      // The token is in the path, never in a query string.
      expect(message.body).not.toContain(`${token}?`);
      expect(message.body).not.toContain("token=");
      const resolved = await resolveApprovalLink(token, { db });
      expect(resolved).toMatchObject({ status: "valid", approvalId });
      const owner = message.to === a.anita.email ? a.anita : dora;
      expect(resolved).toMatchObject({ membershipId: owner.membershipId });
    }
    expect(new Set(email.sent.map((m) => tokenIn(m.body))).size).toBe(2);
    expect(email.sent[0].subject).toBe(
      "Brightlane Studio needs your approval: Homepage design, round 2",
    );
  });

  it("sends WhatsApp only to people who opted in, and records the rest as not sent", async () => {
    const { a } = await world();
    await optIn(a.anita.userId);
    // Opted in, then out again: also no message.
    await optIn(a.karan.userId, "+919812345678");
    await db.user.update({
      where: { id: a.karan.userId },
      data: { whatsappOptOutAt: new Date("2026-12-05T00:00:00Z") },
    });
    const t = await task(a);
    const { email, whatsapp, deps } = providers();
    const { approvalId, outcome } = await send(a, t, deps);

    expect(email.sent).toHaveLength(2);
    expect(whatsapp.sent).toHaveLength(1);
    expect(whatsapp.sent[0]).toMatchObject({ to: PHONE, template: "approval_request" });
    expect(whatsapp.sent[0].params.link).toMatch(new RegExp(`^${ORIGIN}/approve/[0-9a-f]{64}$`));
    expect(outcome).toMatchObject({
      delivery: { emailsSent: 2, whatsappSent: 1, failed: 0 },
    });
    const skipped = await db.approvalMessage.findMany({
      where: { approvalId, channel: "WHATSAPP", skippedReason: "no-consent" },
    });
    expect(skipped.map((row) => row.membershipId)).toEqual([a.karan.membershipId]);
    expect(skipped[0].outboxId).toBeNull();
    expect((await outboxOf(a.admin.workspaceId)).whatsapp).toHaveLength(1);

    const view = await getSentMessages(a.admin, t.key, db);
    const byName = Object.fromEntries(view!.people.map((p) => [p.name, p]));
    expect(byName["Anita Rao"].whatsapp?.state).toBe("sent");
    expect(byName["Karan Malhotra"].whatsapp?.state).toBe("skipped");
    expect(byName["Karan Malhotra"].emailMessage?.state).toBe("sent");
  });

  it("asks the dialog who also gets WhatsApp, without the number", async () => {
    const { a } = await world();
    await optIn(a.anita.userId);
    const t = await task(a);
    const view = await getClientApproval(a.admin, t.key, db);
    expect(view?.recipients).toEqual([
      expect.objectContaining({ name: "Anita Rao", whatsapp: true }),
      expect.objectContaining({ name: "Karan Malhotra", whatsapp: false }),
    ]);
    expect(JSON.stringify(view)).not.toContain(PHONE.slice(3));
  });

  it("messages nobody when the send rolls back", async () => {
    const { a } = await world();
    await optIn(a.anita.userId);
    const t = await task(a);
    const { email, whatsapp, deps } = providers();
    // The link cannot be made without a secret: this fails inside the
    // transaction, after the task and the request were already written.
    vi.stubEnv("AUTH_SECRET", "");
    await expect(sendToClient(a.admin, t.key, t.deliverableId, db, deps)).rejects.toThrow();
    vi.stubEnv("AUTH_SECRET", "s".repeat(40));

    expect(email.sent).toEqual([]);
    expect(whatsapp.sent).toEqual([]);
    const outbox = await outboxOf(a.admin.workspaceId);
    expect(outbox.emails).toEqual([]);
    expect(outbox.whatsapp).toEqual([]);
    expect(outbox.jobs).toEqual([]);
    expect(await db.approval.count({ where: { taskId: t.id } })).toBe(0);
    expect(await db.approvalMessage.count({ where: { workspaceId: a.admin.workspaceId } })).toBe(0);
    expect(await db.approvalLinkToken.count({ where: { workspaceId: a.admin.workspaceId } })).toBe(0);
    expect(
      (await db.task.findUniqueOrThrow({ where: { id: t.id } })).visibility,
    ).toBe("INTERNAL");
    expect((await db.deliverable.findUniqueOrThrow({ where: { id: t.deliverableId } })).sharedAt).toBeNull();
  });

  it("queues nothing for a send that is blocked or denied", async () => {
    const { a, b } = await world();
    const t = await task(a);
    await db.membership.updateMany({
      where: { workspaceId: a.admin.workspaceId, role: "CLIENT" },
      data: { deactivatedAt: new Date() },
    });
    const { email, deps } = providers();
    expect(await sendToClient(a.admin, t.key, t.deliverableId, db, deps)).toEqual({
      status: "blocked",
      reason: "no-users",
    });
    expect(await sendToClient(b.admin, t.key, t.deliverableId, db, deps)).toEqual({
      status: "denied",
    });
    expect(email.sent).toEqual([]);
    const outbox = await outboxOf(a.admin.workspaceId);
    expect([outbox.emails, outbox.whatsapp, outbox.jobs].map((rows) => rows.length)).toEqual([0, 0, 0]);
  });

  it("carries no internal data and nothing about another client", async () => {
    const { a } = await world();
    await optIn(a.anita.userId);
    const t = await task(a);
    const { email, whatsapp, deps } = providers();
    await send(a, t, deps);

    const secrets = [
      "INTERNAL-DESCRIPTION-DETAIL",
      "INTERNAL-NOTE-ONLY-US",
      "INTERNAL-FILE",
      "Neha", // the owner
      "Arjun",
      "Mehta",
      a.admin.membershipId,
      a.neha.email,
      a.arjun.email,
      "Northstar",
      "Nina",
      a.nina.email,
      "In progress",
      "2026-12-31",
      PHONE,
      PHONE.slice(3),
    ];
    const everything = [
      ...email.sent.flatMap((m) => [m.subject, m.body]),
      ...whatsapp.sent.map((m) => JSON.stringify(m.params)),
    ];
    // The stored copies too: that is what Retry sends.
    const outbox = await outboxOf(a.admin.workspaceId);
    everything.push(
      ...outbox.emails.flatMap((m) => [m.subject, m.body]),
      ...outbox.whatsapp.map((m) => JSON.stringify(m.params)),
    );
    expect(everything.length).toBeGreaterThan(4);
    for (const text of everything) {
      for (const secret of secrets) expect(text, secret).not.toContain(secret);
    }
    // Only what the client may see, and only their own name.
    const toAnita = email.sent.find((m) => m.to === a.anita.email)!;
    expect(toAnita.body).toContain("Hi Anita,");
    expect(toAnita.body).toContain('"Homepage design, round 2" (version 1)');
    expect(toAnita.body).toContain("Brightlane Studio");
    expect(toAnita.body).not.toContain("Karan");
    expect(toAnita.body).not.toContain(a.karan.email);
    expect(whatsapp.sent[0].params).toMatchObject({
      agency: "Brightlane Studio",
      name: "Anita",
      task: "Homepage design, round 2",
      version: "1",
    });
    // No token anywhere else the staff can see.
    const staffView = JSON.stringify([
      await getSentMessages(a.admin, t.key, db),
      await getClientApproval(a.admin, t.key, db),
    ]);
    expect(staffView).not.toMatch(/[0-9a-f]{64}/);
    expect(staffView).not.toContain("/approve/");
  });

  it("queues the one reminder, 48 hours on, once per request", async () => {
    const { a } = await world();
    const t = await task(a);
    const before = Date.now();
    const { approvalId } = await send(a, t, providers().deps);
    const jobs = (await outboxOf(a.admin.workspaceId)).jobs;
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({
      kind: "approval.reminder",
      dedupeKey: `approval-reminder:${approvalId}`,
      status: "PENDING",
      payload: { approvalId },
    });
    expect(jobs[0].runAt.getTime() - before).toBeGreaterThanOrEqual(48 * 3_600_000 - 5_000);
    expect(jobs[0].runAt.getTime() - before).toBeLessThan(48 * 3_600_000 + 60_000);

    // A re-sent request (withdrawn, then sent again) is a new request, new job.
    await withdrawApproval(a.admin, t.key, approvalId, db);
    const second = await send(a, t, providers().deps);
    const keys = (await outboxOf(a.admin.workspaceId)).jobs.map((job) => job.dedupeKey).sort();
    expect(keys).toEqual(
      [`approval-reminder:${approvalId}`, `approval-reminder:${second.approvalId}`].sort(),
    );
  });

  it("does not let a reminder with no handler break the runner", async () => {
    const { a } = await world();
    const t = await task(a);
    const { approvalId } = await send(a, t, providers().deps);
    const due = new Date(Date.now() + 49 * 3_600_000);
    const other = await db.scheduledJob.create({
      data: { kind: "other.kind", dedupeKey: `s42-${randomUUID()}`, runAt: due, payload: {} },
    });
    let ran = 0;
    const summary = await runDueJobs({
      now: due,
      db,
      dedupePrefix: undefined,
      handlers: { "other.kind": async () => void (ran += 1) },
    });
    expect(summary.errors).toEqual([]);
    expect(ran).toBe(1);
    expect((await db.scheduledJob.findUniqueOrThrow({ where: { id: other.id } })).status).toBe("DONE");
    // The reminder was claimed, failed for want of a handler and waits to retry.
    const reminder = await db.scheduledJob.findUniqueOrThrow({
      where: { dedupeKey: `approval-reminder:${approvalId}` },
    });
    expect(reminder).toMatchObject({ status: "PENDING", attempts: 1 });
    expect(reminder.lastError).toContain("approval.reminder");
  });
});

describe("what was sent, and Retry", () => {
  async function failedSend() {
    const { a, b } = await world();
    await optIn(a.anita.userId);
    const t = await task(a);
    const { email, whatsapp, deps } = providers();
    email.failWith("mailbox full");
    whatsapp.failWith("gateway down");
    const { approvalId, outcome } = await send(a, t, deps);
    return { a, b, t, email, whatsapp, deps, approvalId, outcome };
  }

  it("shows a failure with Retry, and never the provider's words", async () => {
    const { a, t, outcome } = await failedSend();
    expect(outcome).toMatchObject({ delivery: { emailsSent: 0, whatsappSent: 0, failed: 3 } });
    const view = (await getSentMessages(a.admin, t.key, db))!;
    expect(view.pending).toBe(true);
    const anita = view.people.find((p) => p.name === "Anita Rao")!;
    expect(anita.emailMessage).toMatchObject({ state: "failed", retryable: true });
    expect(anita.whatsapp).toMatchObject({ state: "failed", retryable: true });
    const karan = view.people.find((p) => p.name === "Karan Malhotra")!;
    expect(karan.whatsapp).toMatchObject({ state: "skipped", retryable: false });
    const text = JSON.stringify(view);
    expect(text).not.toContain("mailbox full");
    expect(text).not.toContain("gateway down");
    expect(text).not.toContain(PHONE);
    expect(view.expires).toMatch(/^\d{1,2} \w{3} \d{4}$/);
  });

  it("retries a failed message once, and a repeat or a double click sends nothing more", async () => {
    const { a, t, email, whatsapp, deps } = await failedSend();
    email.recover();
    const view = (await getSentMessages(a.admin, t.key, db))!;
    const ids = view.people.flatMap((p) => (p.emailMessage ? [p.emailMessage.id] : []));

    // Two at once for the same message: one wins.
    const both = await Promise.all([
      retryApprovalMessage(a.admin, t.key, ids[0], db, deps),
      retryApprovalMessage(a.admin, t.key, ids[0], db, deps),
    ]);
    expect(both.map((r) => (r.status === "ok" ? r.result : r.status)).sort()).toEqual([
      "sent",
      "unchanged",
    ]);
    expect(email.sent).toHaveLength(1);
    // Again after it went out: nothing.
    expect(await retryApprovalMessage(a.admin, t.key, ids[0], db, deps)).toMatchObject({
      status: "ok",
      result: "unchanged",
    });
    expect(email.sent).toHaveLength(1);

    const after = (await getSentMessages(a.admin, t.key, db))!;
    const [first] = after.people;
    expect(first.emailMessage).toMatchObject({ state: "sent", retryable: false });
    expect(after.retriedAt).not.toBeNull();

    // Still failing: it stays failed, and can be tried again later.
    const failing = after.people.find((p) => p.whatsapp?.state === "failed")!;
    expect(await retryApprovalMessage(a.admin, t.key, failing.whatsapp!.id, db, deps)).toMatchObject({
      status: "ok",
      channel: "whatsapp",
      result: "failed",
    });
    whatsapp.recover();
    expect(await retryApprovalMessage(a.admin, t.key, failing.whatsapp!.id, db, deps)).toMatchObject({
      status: "ok",
      result: "sent",
      to: "Anita Rao",
    });
    expect(whatsapp.sent).toHaveLength(1);
    expect(await retryApprovalMessage(a.admin, t.key, failing.whatsapp!.id, db, deps)).toMatchObject({
      result: "unchanged",
    });
    expect(whatsapp.sent).toHaveLength(1);
  });

  it("lets the client's assigned Manager retry, and nobody else on the staff", async () => {
    const { a, b, t, deps } = await failedSend();
    const view = (await getSentMessages(a.admin, t.key, db))!;
    const id = view.people[0].emailMessage!.id;

    expect(await getSentMessages(a.arjun, t.key, db)).not.toBeNull();
    for (const actor of [a.neha, a.farah, a.rahul, a.anita, a.karan, b.admin]) {
      expect(await getSentMessages(actor, t.key, db), actor.role).toBeNull();
      expect(await retryApprovalMessage(actor, t.key, id, db, deps), actor.role).toEqual({
        status: "denied",
      });
    }
    // Nothing was retried by any of them.
    expect((await db.outboundEmail.findMany({ where: { workspaceId: a.admin.workspaceId } })).map((m) => m.attempts)).toEqual([1, 1]);
    expect(await retryApprovalMessage(a.arjun, t.key, id, db, deps)).toMatchObject({ status: "ok" });
  });

  it("denies a message of another task or another workspace, and a guessed id", async () => {
    const { a, b, t, deps } = await failedSend();
    const other = await task(a);
    const inB = await task(b);
    await send(b, inB, providers().deps);
    const mineId = (await getSentMessages(a.admin, t.key, db))!.people[0].emailMessage!.id;
    const foreign = await db.approvalMessage.findFirstOrThrow({
      where: { workspaceId: b.admin.workspaceId, channel: "EMAIL" },
    });
    for (const [key, id] of [
      [other.key, mineId], // another task of the same workspace
      [t.key, foreign.id], // another workspace's message
      [t.key, randomUUID()],
      [t.key, 7],
      [t.key, "'; DROP TABLE approvals; --"],
    ] as const) {
      expect(await retryApprovalMessage(a.admin, key, id, db, deps)).toEqual({ status: "denied" });
    }
    expect(await getSentMessages(a.admin, inB.key, db)).toBeNull();
  });

  it("refuses a retry once the request is closed, so no dead link is sent", async () => {
    const { a, t, deps, approvalId, email } = await failedSend();
    email.recover();
    const id = (await getSentMessages(a.admin, t.key, db))!.people[0].emailMessage!.id;
    await withdrawApproval(a.admin, t.key, approvalId, db);
    expect(await retryApprovalMessage(a.admin, t.key, id, db, deps)).toEqual({ status: "gone" });
    expect(email.sent).toEqual([]);
    const view = (await getSentMessages(a.admin, t.key, db))!;
    expect(view.pending).toBe(false);
    expect(view.expires).toBeNull();
    expect(view.people.every((p) => !p.emailMessage?.retryable && !p.whatsapp?.retryable)).toBe(true);
  });

  it("reads Sending for a queued message, and offers Retry once it has been stuck for minutes", async () => {
    const { a } = await world();
    const t = await task(a);
    const { deps } = providers();
    await send(a, t, deps);
    await db.outboundEmail.updateMany({
      where: { workspaceId: a.admin.workspaceId },
      data: { status: "PENDING" },
    });
    const soon = (await getSentMessages(a.admin, t.key, db))!;
    expect(soon.people[0].emailMessage).toMatchObject({ state: "queued", retryable: false });
    const later = (await getSentMessages(a.admin, t.key, db, new Date(Date.now() + 5 * 60_000)))!;
    expect(later.people[0].emailMessage).toMatchObject({ state: "queued", retryable: true });
  });

  it("says so for a request with no messages recorded, and for a task never sent", async () => {
    const { a } = await world();
    const t = await task(a);
    expect(await getSentMessages(a.admin, t.key, db)).toBeNull();
    // A request made before messages existed.
    await db.deliverable.update({ where: { id: t.deliverableId }, data: { sharedAt: new Date() } });
    await db.approval.create({
      data: {
        workspaceId: a.admin.workspaceId,
        taskId: t.id,
        deliverableId: t.deliverableId,
        requestedById: a.admin.membershipId,
      },
    });
    const view = (await getSentMessages(a.admin, t.key, db))!;
    expect(view.people).toEqual([]);
    expect(view.pending).toBe(true);
  });

  it("keeps the phone number out of every staff view", async () => {
    const { a } = await world();
    await optIn(a.anita.userId);
    const t = await task(a);
    await send(a, t, providers().deps);
    const everything = JSON.stringify([
      await getSentMessages(a.admin, t.key, db),
      await getClientApproval(a.admin, t.key, db),
      await getClientApproval(a.arjun, t.key, db),
    ]);
    expect(everything).not.toContain("9876543210");
    expect(everything).not.toContain(PHONE);
  });

  it("makes each link last 14 days", async () => {
    const { a } = await world();
    const t = await task(a);
    const { approvalId } = await send(a, t, providers().deps);
    const links = await db.approvalLinkToken.findMany({ where: { approvalId } });
    for (const link of links) {
      const days = (link.expiresAt.getTime() - link.createdAt.getTime()) / DAY;
      expect(days).toBeGreaterThan(13.9);
      expect(days).toBeLessThan(14.1);
    }
  });
});
