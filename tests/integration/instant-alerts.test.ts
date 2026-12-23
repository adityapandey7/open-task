// E07 S60: instant email and WhatsApp alerts against a real database. Assigned,
// mentioned and an approval decision queue an email (and, for someone who ticked
// it and opted in, a WhatsApp message) in the same transaction as the
// notification; a job delivers them after the commit, asking again whether the
// person may still be told. Nothing else sends anything. Fake providers only.
// Every assertion is about rows this test made, in its own workspaces.
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";
import { deliverJobKey, NOTIFY_DELIVER_JOB } from "../../src/lib/notification";
import { forWorkspace } from "../../src/server/data";
import { createDbClient } from "../../src/server/db";
import { FakeEmailProvider } from "../../src/server/email";
import { runDueJobs } from "../../src/server/jobs";
import { jobHandlers } from "../../src/server/jobs/handlers";
import { notifyDeliverHandler } from "../../src/server/notify/deliver";
import { notifyAssigned } from "../../src/server/notify/events";
import { FakeWhatsAppProvider } from "../../src/server/whatsapp";
import { decidePortalApproval } from "../../src/server/portal/write";
import type { WorkActor } from "../../src/server/work/actor";
import { decideApproval, sendToClient } from "../../src/server/work/client-approval";
import { postComment } from "../../src/server/work/comments";
import { workspaceStatuses } from "../../src/server/work/statuses";
import {
  applyFields,
  createTask,
  holdVisibleTask,
  updateTask,
} from "../../src/server/work/tasks";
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
const DAY = 86_400_000;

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
  await data.clients.addManagers(acme.id, [arjun.membershipId]);
  const anita = await person(workspaceId, "CLIENT", `Anita ${tag}`, acme.id);
  const statuses = await workspaceStatuses(data);
  return { admin, arjun, neha, ravi, farah, acme, anita, data, tag, statuses };
}
type World = Awaited<ReturnType<typeof build>>;

async function world() {
  const seeded = await seedTwoWorkspaces(db);
  return { a: await build(seeded.a), b: await build(seeded.b) };
}

async function make(
  w: World,
  options: { by?: WorkActor; owner?: WorkActor; title?: string; client?: boolean } = {},
) {
  const by = options.by ?? w.admin;
  const title = options.title ?? `Task ${hex()}`;
  const made = await createTask(
    by,
    {
      title,
      description: "",
      clientId: options.client === false ? "" : w.acme.id,
      projectId: "",
      ownerId: (options.owner ?? by).membershipId,
      statusId: "",
      priority: "MEDIUM",
      startDate: "",
      dueDate: "",
    },
    db,
  );
  if (made.status !== "ok") throw new Error(JSON.stringify(made));
  const row = await db.task.findFirstOrThrow({
    where: { workspaceId: by.workspaceId, number: Number(made.key.slice(2)) },
  });
  return { key: made.key, id: row.id, title };
}

const emailsTo = (who: Person) =>
  db.outboundEmail.findMany({
    where: { workspaceId: who.workspaceId, to: who.email },
    orderBy: { createdAt: "asc" },
  });
const chatsTo = (who: Person) =>
  db.outboundWhatsApp.findMany({
    where: { workspaceId: who.workspaceId, userId: who.userId },
    orderBy: { createdAt: "asc" },
  });
const jobsOf = (w: World) =>
  db.scheduledJob.findMany({
    where: { workspaceId: w.admin.workspaceId, kind: NOTIFY_DELIVER_JOB },
  });

/** Opts the person in to WhatsApp with a number, and ticks it for the event. */
async function wantsWhatsApp(
  w: World,
  who: Person,
  event: "ASSIGNED" | "MENTIONED" | "APPROVAL_DECIDED" = "ASSIGNED",
) {
  await db.user.update({
    where: { id: who.userId },
    data: {
      phone: "+919876543210",
      whatsappOptInAt: new Date(Date.now() - DAY),
      whatsappOptOutAt: null,
    },
  });
  await db.notificationPreference.create({
    data: {
      workspaceId: w.admin.workspaceId,
      membershipId: who.membershipId,
      event,
      channel: "WHATSAPP",
      enabled: true,
    },
  });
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

/** Delivers what this workspace has queued, as the scheduler would. */
const deliver = (
  w: World,
  handlers: ReturnType<typeof providers>["handlers"],
  now = new Date(Date.now() + 1000),
) =>
  runDueJobs({
    now,
    handlers,
    db,
    dedupePrefix: `${NOTIFY_DELIVER_JOB}:${w.admin.workspaceId}:`,
  });

describe("assigned", () => {
  it("queues an email with [#T-n] first, in the create's own transaction, and sends it after", async () => {
    const { a } = await world();
    const p = providers();
    const t = await make(a, { owner: a.neha, title: `Review ${hex()}` });

    // Queued, not sent: the action only writes.
    const [queued] = await emailsTo(a.neha);
    expect(queued).toMatchObject({ status: "PENDING", attempts: 0, workspaceId: a.admin.workspaceId });
    expect(queued.subject).toMatch(new RegExp(`^\\[#${t.key}\\] .+ assigned you: ${t.title}$`));
    expect(queued.body).toContain(`/tasks/${t.key}`);
    expect(queued.body).toContain(`Task: ${t.key} ${t.title}`);
    expect(queued.body).toContain(`Client: ${a.acme.name}`);
    expect(await chatsTo(a.neha)).toEqual([]);
    expect(p.email.sent).toEqual([]);

    const [job] = await jobsOf(a);
    expect(job.dedupeKey).toMatch(
      new RegExp(`^${NOTIFY_DELIVER_JOB}:${a.admin.workspaceId}:`),
    );
    expect(await deliver(a, p.handlers)).toMatchObject({ claimed: 1, done: 1, failed: 0 });
    expect(p.email.sent).toHaveLength(1);
    expect(p.email.sent[0]).toMatchObject({ to: a.neha.email, subject: queued.subject });
    expect((await emailsTo(a.neha))[0].status).toBe("SENT");
  });

  it("an assigned email carries the notification header, a signed Reply-To, a Message-ID and the reply hint (E10 S85)", async () => {
    const saved = [process.env.REPLY_TOKEN_SECRET, process.env.INBOUND_EMAIL_DOMAIN];
    process.env.REPLY_TOKEN_SECRET = `s85-${hex()}${hex()}`;
    process.env.INBOUND_EMAIL_DOMAIN = "in.example.test";
    try {
      const { a } = await world();
      const p = providers();
      const t = await make(a, { owner: a.neha });
      await deliver(a, p.handlers);
      const row = (await emailsTo(a.neha))[0];
      const headers = row.headers as Record<string, string>;
      expect(headers["X-OpenTask-Notification"]).toBe("assigned");
      expect(headers["Reply-To"]).toMatch(
        new RegExp(`^reply\\+${t.key.slice(2)}\\.${a.admin.workspaceId.replace(/-/g, "")}\\.[0-9a-f]{16}@in\\.example\\.test$`),
      );
      expect(headers["Message-ID"]).toBe(`<${row.messageId}>`);
      expect(row).toMatchObject({ taskId: t.id, status: "SENT" });
      expect(row.body).toContain("Need 2 more days");
      expect(row.body).not.toContain("Replies to this email are not read");
      // What the provider was handed has the same headers.
      expect(p.email.sent[0].headers?.["Reply-To"]).toBe(headers["Reply-To"]);
    } finally {
      if (saved[0] === undefined) delete process.env.REPLY_TOKEN_SECRET;
      else process.env.REPLY_TOKEN_SECRET = saved[0];
      if (saved[1] === undefined) delete process.env.INBOUND_EMAIL_DOMAIN;
      else process.env.INBOUND_EMAIL_DOMAIN = saved[1];
    }
  });

  it("an email with no reply secret set has no Reply-To and no hint", async () => {
    const saved = [process.env.REPLY_TOKEN_SECRET, process.env.AUTH_SECRET, process.env.INBOUND_SECRET];
    delete process.env.REPLY_TOKEN_SECRET;
    delete process.env.AUTH_SECRET;
    delete process.env.INBOUND_SECRET;
    try {
      const { a } = await world();
      await make(a, { owner: a.neha });
      const headers = ((await emailsTo(a.neha))[0].headers ?? {}) as Record<string, string>;
      expect(headers["Reply-To"]).toBeUndefined();
    } finally {
      for (const [i, name] of ["REPLY_TOKEN_SECRET", "AUTH_SECRET", "INBOUND_SECRET"].entries()) {
        if (saved[i] !== undefined) process.env[name] = saved[i];
      }
    }
  });

  it("asks for no reply while email goes out for real and none can come in (E11 S96)", async () => {
    vi.stubEnv("REPLY_TOKEN_SECRET", `s96-${hex()}${hex()}`);
    vi.stubEnv("EMAIL_PROVIDER", "resend");
    try {
      const { a } = await world();
      await make(a, { owner: a.neha });
      const row = (await emailsTo(a.neha))[0];
      expect(row.headers).not.toHaveProperty("Reply-To");
      expect(row.body).toContain("Replies to this email are not read");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("asks for a reply again once email comes in for real, at a domain of our own (E11 S97)", async () => {
    vi.stubEnv("REPLY_TOKEN_SECRET", `s97-${hex()}${hex()}`);
    vi.stubEnv("EMAIL_PROVIDER", "resend");
    vi.stubEnv("INBOUND_PROVIDER", "resend");
    try {
      const { a } = await world();
      const task = async (domain: string) => {
        vi.stubEnv("INBOUND_EMAIL_DOMAIN", domain);
        const t = await make(a, { owner: a.neha });
        return (await emailsTo(a.neha)).find((row) => row.taskId === t.id)!;
      };
      const row = await task("in.example.test");
      expect((row.headers as Record<string, string>)["Reply-To"]).toMatch(/^reply\+.+@in\.example\.test$/);
      expect(row.body).toContain("Need 2 more days");
      expect(row.body).not.toContain("Replies to this email are not read");

      const without = await task("");
      expect(without.headers).not.toHaveProperty("Reply-To");
      expect(without.body).toContain("Replies to this email are not read");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("sends WhatsApp as well for someone who ticked it and opted in", async () => {
    const { a } = await world();
    const p = providers();
    await wantsWhatsApp(a, a.neha);
    const t = await make(a, { owner: a.neha, title: `Poster ${hex()}` });
    const [chat] = await chatsTo(a.neha);
    expect(chat).toMatchObject({ template: "task_assigned", status: "PENDING" });
    expect(chat.params).toMatchObject({ key: t.key, title: t.title, client: a.acme.name });
    await deliver(a, p.handlers);
    expect(p.whatsapp.sent).toHaveLength(1);
    expect(p.whatsapp.sent[0]).toMatchObject({ to: "+919876543210", template: "task_assigned" });
    expect(p.email.sent).toHaveLength(1);
  });

  it("sends no WhatsApp to someone who ticked it without opting in", async () => {
    const { a } = await world();
    await db.notificationPreference.create({
      data: {
        workspaceId: a.admin.workspaceId,
        membershipId: a.neha.membershipId,
        event: "ASSIGNED",
        channel: "WHATSAPP",
        enabled: true,
      },
    });
    await make(a, { owner: a.neha });
    expect(await chatsTo(a.neha)).toEqual([]);
    expect(await emailsTo(a.neha)).toHaveLength(1);
  });

  it("follows the person's own choice: email off sends none, every channel off queues nothing at all", async () => {
    const { a } = await world();
    const set = (who: Person, channel: "EMAIL" | "IN_APP") =>
      db.notificationPreference.create({
        data: {
          workspaceId: a.admin.workspaceId,
          membershipId: who.membershipId,
          event: "ASSIGNED",
          channel,
          enabled: false,
        },
      });
    await set(a.neha, "EMAIL");
    await set(a.ravi, "EMAIL");
    await set(a.ravi, "IN_APP");
    await make(a, { owner: a.neha });
    await make(a, { owner: a.ravi });
    expect(await emailsTo(a.neha)).toEqual([]);
    expect(await emailsTo(a.ravi)).toEqual([]);
    expect(await jobsOf(a)).toEqual([]);
    // The notification itself is still stored once, for the once-only record.
    expect(
      await db.notification.count({ where: { workspaceId: a.admin.workspaceId, recipientId: a.ravi.membershipId } }),
    ).toBe(1);
  });

  it("sends nothing for your own action, or to a Client", async () => {
    const { a } = await world();
    await make(a, { by: a.neha, owner: a.neha, client: false });
    expect(await emailsTo(a.neha)).toEqual([]);
    // A Client cannot own a task through the action; ask the pipeline directly.
    const t = await make(a, { owner: a.ravi });
    const result = await forWorkspace(a.admin, db).transaction((tx) =>
      notifyAssigned(tx, {
        taskId: t.id,
        ownerId: a.anita.membershipId,
        actorId: a.admin.membershipId,
        version: 9,
      }),
    );
    expect(result.skipped).toEqual([{ id: a.anita.membershipId, reason: "client" }]);
    expect(await emailsTo(a.anita)).toEqual([]);
    expect(await chatsTo(a.anita)).toEqual([]);
  });

  it("a rolled-back action queues and sends nothing", async () => {
    const { a } = await world();
    const p = providers();
    const t = await make(a, { owner: a.neha });
    const jobsBefore = (await jobsOf(a)).length;
    await expect(
      forWorkspace(a.admin, db).transaction(async (tx) => {
        const held = await holdVisibleTask(a.admin, Number(t.key.slice(2)), tx);
        await applyFields(a.admin, held!.task, { ownerId: a.ravi.membershipId }, tx);
        throw new Error("rolled back");
      }),
    ).rejects.toThrow("rolled back");
    expect(await emailsTo(a.ravi)).toEqual([]);
    expect(await chatsTo(a.ravi)).toEqual([]);
    expect(await jobsOf(a)).toHaveLength(jobsBefore);
    await deliver(a, p.handlers);
    expect(p.email.sent.map((m) => m.to)).toEqual([a.neha.email]);
  });

  it("any other change sends nothing: title, status, due date, a plain comment, taking it off someone", async () => {
    const { a } = await world();
    const t = await make(a, { owner: a.neha });
    const emails = await db.outboundEmail.count({ where: { workspaceId: a.admin.workspaceId } });
    const jobs = (await jobsOf(a)).length;
    const status = a.statuses.find((s) => s.name === "In progress") ?? a.statuses[1];
    expect(
      await updateTask(
        a.admin,
        t.key,
        0,
        { title: `Renamed ${hex()}`, priority: "HIGH", dueDate: "2026-12-30", statusId: status.id },
        db,
      ),
    ).toEqual({ status: "ok" });
    expect(await postComment(a.admin, t.key, { body: "A plain comment", visibility: "INTERNAL", mentions: [] }, db)).toMatchObject({ status: "ok" });
    expect(await db.outboundEmail.count({ where: { workspaceId: a.admin.workspaceId } })).toBe(emails);
    expect(await db.outboundWhatsApp.count({ where: { workspaceId: a.admin.workspaceId } })).toBe(0);
    expect(await jobsOf(a)).toHaveLength(jobs);
    // Handing it to someone else tells the new owner, never the old one.
    await updateTask(a.admin, t.key, 1, { ownerId: a.ravi.membershipId }, db);
    expect(await emailsTo(a.neha)).toHaveLength(1);
    expect(await emailsTo(a.ravi)).toHaveLength(1);
  });

  it("a repeat of the same event queues once", async () => {
    const { a } = await world();
    const t = await make(a, { owner: a.neha });
    const again = () =>
      forWorkspace(a.admin, db).transaction((tx) =>
        notifyAssigned(tx, {
          taskId: t.id,
          ownerId: a.neha.membershipId,
          actorId: a.admin.membershipId,
          version: 0,
        }),
      );
    expect((await again()).stored).toBe(0);
    expect((await again()).stored).toBe(0);
    expect(await emailsTo(a.neha)).toHaveLength(1);
    expect(await jobsOf(a)).toHaveLength(1);
  });
});

describe("delivery", () => {
  it("a duplicate run sends once: the handler run twice, and two runners at once", async () => {
    const { a } = await world();
    const p = providers();
    await wantsWhatsApp(a, a.neha);
    await make(a, { owner: a.neha });
    const [job] = await jobsOf(a);
    const handler = notifyDeliverHandler({
      email: { provider: p.email },
      whatsapp: { provider: p.whatsapp },
    });
    const context = { now: new Date(), db };
    await handler(job, context);
    await handler(job, context);
    expect(p.email.sent).toHaveLength(1);
    expect(p.whatsapp.sent).toHaveLength(1);

    const second = await world();
    const q = providers();
    await make(second.a, { owner: second.a.neha });
    const [one, two] = await Promise.all([
      deliver(second.a, q.handlers),
      deliver(second.a, q.handlers),
    ]);
    expect(one.claimed + two.claimed).toBe(1);
    expect(q.email.sent).toHaveLength(1);
  });

  it("consent withdrawn after queuing ends the WhatsApp message as SKIPPED, the email still goes", async () => {
    const { a } = await world();
    const p = providers();
    await wantsWhatsApp(a, a.neha);
    await make(a, { owner: a.neha });
    expect((await chatsTo(a.neha))[0].status).toBe("PENDING");
    await db.user.update({
      where: { id: a.neha.userId },
      data: { whatsappOptOutAt: new Date() },
    });
    expect(await deliver(a, p.handlers)).toMatchObject({ done: 1, failed: 0 });
    expect(p.whatsapp.sent).toEqual([]);
    expect((await chatsTo(a.neha))[0]).toMatchObject({
      status: "SKIPPED",
      lastError: "No consent at delivery",
    });
    expect(p.email.sent).toHaveLength(1);
    expect((await emailsTo(a.neha))[0].status).toBe("SENT");
  });

  it("a person deactivated after queuing is sent nothing: both end SKIPPED", async () => {
    const { a } = await world();
    const p = providers();
    await wantsWhatsApp(a, a.neha);
    await make(a, { owner: a.neha });
    await db.membership.update({
      where: { id: a.neha.membershipId },
      data: { deactivatedAt: new Date() },
    });
    await deliver(a, p.handlers);
    expect(p.email.sent).toEqual([]);
    expect(p.whatsapp.sent).toEqual([]);
    expect((await emailsTo(a.neha))[0].status).toBe("SKIPPED");
    expect((await chatsTo(a.neha))[0].status).toBe("SKIPPED");
  });

  it("someone who can no longer see the task is sent nothing", async () => {
    const { a } = await world();
    const p = providers();
    // A Guest sees only the tasks they own or watch.
    const t = await make(a, { owner: a.farah });
    expect(await emailsTo(a.farah)).toHaveLength(1);
    await db.task.update({ where: { id: t.id }, data: { ownerId: a.ravi.membershipId } });
    await deliver(a, p.handlers);
    expect(p.email.sent).toEqual([]);
    expect((await emailsTo(a.farah))[0].status).toBe("SKIPPED");
  });

  it("a provider failure is retried and goes out once", async () => {
    const { a } = await world();
    const p = providers();
    await make(a, { owner: a.neha });
    p.email.failWith("Mailbox full");
    expect(await deliver(a, p.handlers)).toMatchObject({ claimed: 1, retried: 1 });
    expect((await emailsTo(a.neha))[0]).toMatchObject({ status: "FAILED", attempts: 1 });
    p.email.recover();
    // After the back-off the same job runs again.
    expect(await deliver(a, p.handlers, new Date(Date.now() + 2 * DAY))).toMatchObject({
      claimed: 1,
      done: 1,
    });
    expect(p.email.sent).toHaveLength(1);
    expect((await emailsTo(a.neha))[0]).toMatchObject({ status: "SENT", attempts: 2 });
  });
});

describe("mentioned", () => {
  it("quotes the comment in the email only, and never in WhatsApp", async () => {
    const { a } = await world();
    const p = providers();
    await wantsWhatsApp(a, a.neha, "MENTIONED");
    const t = await make(a, { owner: a.neha, title: `Proof ${hex()}` });
    // Neha owns it, so she may see it; the Admin mentions her.
    await db.outboundEmail.deleteMany({ where: { workspaceId: a.admin.workspaceId } });
    const secret = `check the bleed on page 3 ${hex()}`;
    const posted = await postComment(
      a.admin,
      t.key,
      { body: `@${await nameOf(a.neha)} please ${secret}`, visibility: "INTERNAL", mentions: [a.neha.membershipId] },
      db,
    );
    expect(posted.status).toBe("ok");
    const mail = (await emailsTo(a.neha)).find((m) => m.subject.includes("mentioned you"))!;
    expect(mail.subject).toBe(`[#${t.key}] ${await nameOf(a.admin)} mentioned you: ${t.title}`);
    expect(mail.body).toContain(secret);
    const chat = (await chatsTo(a.neha)).find((c) => c.template === "task_mentioned")!;
    expect(JSON.stringify(chat.params)).not.toContain(secret);
    await deliver(a, p.handlers);
    expect(p.whatsapp.sent.filter((m) => m.template === "task_mentioned")).toHaveLength(1);
    expect(JSON.stringify(p.whatsapp.sent)).not.toContain(secret);
  });

  it("tells nobody who cannot read an Internal comment, and queues nothing for the author", async () => {
    const { a } = await world();
    const t = await make(a, { owner: a.neha });
    const before = await db.outboundEmail.count({ where: { workspaceId: a.admin.workspaceId } });
    expect(
      await postComment(a.neha, t.key, { body: "Only a note", visibility: "INTERNAL", mentions: [] }, db),
    ).toMatchObject({ status: "ok" });
    expect(await db.outboundEmail.count({ where: { workspaceId: a.admin.workspaceId } })).toBe(before);
  });
});

async function nameOf(who: WorkActor) {
  const row = await db.membership.findUniqueOrThrow({
    where: { id: who.membershipId },
    select: { user: { select: { name: true, email: true } } },
  });
  return row.user.name ?? row.user.email;
}

describe("approval decision", () => {
  async function waiting(w: World, owner: WorkActor) {
    const t = await make(w, { owner, title: `Posters ${hex()}` });
    const row = await db.deliverable.create({
      data: {
        workspaceId: w.admin.workspaceId,
        taskId: t.id,
        addedById: owner.membershipId,
        kind: "LINK",
        url: "https://example.com/work-v1",
        version: 1,
      },
    });
    expect(await sendToClient(w.admin, t.key, row.id, db)).toMatchObject({ status: "ok" });
    const approval = await db.approval.findFirstOrThrow({
      where: { taskId: t.id, status: "PENDING" },
    });
    return { ...t, approvalId: approval.id };
  }

  it("tells the owner by email when the client approves, once", async () => {
    const { a } = await world();
    const p = providers();
    const t = await waiting(a, a.neha);
    await db.outboundEmail.deleteMany({ where: { workspaceId: a.admin.workspaceId } });
    expect(
      await decidePortalApproval(a.anita, t.key, t.approvalId, { decision: "approve" }, db),
    ).toMatchObject({ status: "ok" });
    await decidePortalApproval(a.anita, t.key, t.approvalId, { decision: "approve" }, db);
    const mails = await emailsTo(a.neha);
    expect(mails).toHaveLength(1);
    expect(mails[0].subject).toBe(
      `[#${t.key}] ${await nameOf(a.anita)} (${a.acme.name}) approved: ${t.title}`,
    );
    expect(mails[0].body).toContain("Decision: Approved");
    expect(mails[0].body).toContain("File: example.com (version 1)");
    await deliver(a, p.handlers);
    expect(p.email.sent.filter((m) => m.to === a.neha.email)).toHaveLength(1);
  });

  it("a request for changes quotes the note in the email, not in WhatsApp", async () => {
    const { a } = await world();
    await wantsWhatsApp(a, a.neha, "APPROVAL_DECIDED");
    const t = await waiting(a, a.neha);
    await db.outboundEmail.deleteMany({ where: { workspaceId: a.admin.workspaceId } });
    await db.outboundWhatsApp.deleteMany({ where: { workspaceId: a.admin.workspaceId } });
    const note = `The price should be Rs 1,299 ${hex()}`;
    await decidePortalApproval(a.anita, t.key, t.approvalId, { decision: "changes", note }, db);
    const [mail] = await emailsTo(a.neha);
    expect(mail.subject).toContain("asked for changes:");
    expect(mail.body).toContain(note);
    const [chat] = await chatsTo(a.neha);
    expect(chat).toMatchObject({ template: "approval_decided" });
    expect(chat.params).toMatchObject({ outcome: "asked for changes" });
    expect(JSON.stringify(chat.params)).not.toContain(note);
  });

  it("a team member deciding for the client tells the owner; the owner deciding tells nobody", async () => {
    const { a } = await world();
    const byManager = await waiting(a, a.neha);
    await db.outboundEmail.deleteMany({ where: { workspaceId: a.admin.workspaceId } });
    await decideApproval(a.arjun, byManager.key, byManager.approvalId, { decision: "approve" }, db);
    const [mail] = await emailsTo(a.neha);
    expect(mail.subject).toContain(`(for ${a.acme.name}) approved:`);

    const own = await waiting(a, a.admin);
    await decideApproval(a.admin, own.key, own.approvalId, { decision: "approve" }, db);
    expect(
      await db.outboundEmail.count({
        where: { workspaceId: a.admin.workspaceId, subject: { startsWith: `[#${own.key}]` } },
      }),
    ).toBe(0);
  });
});

describe("two workspaces", () => {
  it("queues and delivers only inside its own workspace", async () => {
    const { a, b } = await world();
    const p = providers();
    await make(a, { owner: a.neha });
    await make(b, { owner: b.neha });
    // Each workspace's job carries its own key prefix, and a run for one
    // claims nothing of the other's.
    const jobsA = await jobsOf(a);
    const jobsB = await jobsOf(b);
    expect(jobsA).toHaveLength(1);
    expect(jobsB).toHaveLength(1);
    expect(jobsA[0].dedupeKey.startsWith(`${NOTIFY_DELIVER_JOB}:${a.admin.workspaceId}:`)).toBe(true);
    expect(jobsB[0].dedupeKey.startsWith(`${NOTIFY_DELIVER_JOB}:${b.admin.workspaceId}:`)).toBe(true);
    expect(jobsA[0].workspaceId).toBe(a.admin.workspaceId);
    expect(await deliver(a, p.handlers)).toMatchObject({ claimed: 1 });
    expect(p.email.sent.map((m) => m.to)).toEqual([a.neha.email]);
    expect((await emailsTo(b.neha))[0].status).toBe("PENDING");
    expect(await emailsTo(a.neha)).toHaveLength(1);
    expect(await db.outboundEmail.count({ where: { workspaceId: b.admin.workspaceId, to: a.neha.email } })).toBe(0);
    expect(deliverJobKey(a.admin.workspaceId, "x")).not.toBe(deliverJobKey(b.admin.workspaceId, "x"));
  });

  it("a job whose payload names someone from another workspace sends nothing", async () => {
    const { a, b } = await world();
    const p = providers();
    const t = await make(a, { owner: a.neha });
    const stray = await db.outboundEmail.create({
      data: { workspaceId: a.admin.workspaceId, to: b.neha.email, subject: "x", body: "y" },
    });
    const handler = notifyDeliverHandler({ email: { provider: p.email } });
    await handler(
      {
        id: "j",
        kind: NOTIFY_DELIVER_JOB,
        dedupeKey: `k-${hex()}`,
        workspaceId: a.admin.workspaceId,
        payload: { recipientId: b.neha.membershipId, taskId: t.id, emailId: stray.id },
        attempts: 1,
      } as never,
      { now: new Date(), db },
    );
    expect(p.email.sent).toEqual([]);
    expect(await db.outboundEmail.findUniqueOrThrow({ where: { id: stray.id } })).toMatchObject({
      status: "SKIPPED",
    });
  });
});
