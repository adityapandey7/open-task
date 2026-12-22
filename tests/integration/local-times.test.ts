// S106: every instant the staff app words is on the workspace's clock, read back
// from a real database. Everything here happened at 20:30 UTC on Tue 8 Dec 2026,
// which is 02:00 on Wed 9 Dec in India: a text that still read UTC would say
// 8 Dec. The due date is Tue 8 Dec, a calendar day, and must not move.
// Every assertion is on this test's own workspace.
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";
import { DECISION_FIELD, decisionValues } from "../../src/lib/report-confirm";
import { prepareSignInLink } from "../../src/server/auth/links";
import { forWorkspace } from "../../src/server/data";
import { createDbClient } from "../../src/server/db";
import type { WorkActor } from "../../src/server/work/actor";
import { getSentMessages } from "../../src/server/work/approval-messages";
import { getReminder } from "../../src/server/work/approval-reminder";
import { getClientApproval } from "../../src/server/work/client-approval";
import { getComments } from "../../src/server/work/comments";
import { getCustomPanel } from "../../src/server/work/custom-values";
import { getDeliverable } from "../../src/server/work/deliverables";
import { getReply } from "../../src/server/work/email-reply";
import { getEmailSource, getOriginal } from "../../src/server/work/email-source";
import { getHistory } from "../../src/server/work/history";
import { getWorkSection } from "../../src/server/work/my-work";
import { getReportView } from "../../src/server/work/report";
import { getRulePage } from "../../src/server/work/rule-pages";
import { workspaceStatuses } from "../../src/server/work/statuses";
import { getSubtasks } from "../../src/server/work/subtasks";
import { getTask, listTasks } from "../../src/server/work/tasks";
import { getModeNotice } from "../../src/server/work/template-setup";
import {
  createMigratedDatabase,
  databaseUrl,
  dropDatabase,
  randomDatabaseName,
} from "../support/test-database";

const configured = inject("configuredDatabaseUrl");
const url = databaseUrl(configured, randomDatabaseName("test"));
const db = createDbClient(url);
beforeAll(async () => {
  await createMigratedDatabase(url, configured);
});
afterAll(async () => {
  await db.$disconnect();
  await dropDatabase(url, configured);
});

const hex = () => randomBytes(8).toString("hex");
const LATE = new Date("2026-12-08T20:30:00Z");
const SHOWN = "9 Dec 2026, 02:00";
const DUE = new Date("2026-12-08T00:00:00Z");
const NOW = new Date("2026-12-10T06:00:00Z");

async function world() {
  const workspace = await db.workspace.create({
    data: { name: `W ${hex()}`, advancedMode: true },
  });
  const workspaceId = workspace.id;
  const client = await db.clientCompany.create({ data: { workspaceId, name: "Acme Retail" } });
  const person = async (role: WorkActor["role"], name: string) => {
    const email = `${hex()}@example.test`;
    const user = await db.user.create({ data: { email, name } });
    const { id } = await db.membership.create({
      data: { workspaceId, userId: user.id, role, clientId: role === "CLIENT" ? client.id : null },
    });
    return { workspaceId, membershipId: id, role, email } satisfies WorkActor & { email: string };
  };
  const admin = await person("ADMIN", "Arjun Mehta");
  const neha = await person("MEMBER", "Neha Iyer");
  const anita = await person("CLIENT", "Anita Rao");
  const statuses = await workspaceStatuses(forWorkspace(admin, db));
  const statusId = (name: string) => statuses.find((status) => status.name === name)!.id;
  let last = 0;
  const task = async (over: { status?: string; parentId?: string; changedAt?: Date } = {}) => {
    const number = ++last;
    const row = await db.task.create({
      data: {
        workspaceId,
        number,
        title: `Task ${hex()}`,
        clientId: client.id,
        ownerId: neha.membershipId,
        assignedById: admin.membershipId,
        statusId: statusId(over.status ?? "In progress"),
        dueDate: DUE,
        visibility: "SHARED",
        parentId: over.parentId,
        ...(over.changedAt && { statusChangedAt: over.changedAt }),
      },
    });
    return { id: row.id, key: `T-${number}` };
  };
  const version = (taskId: string, number = 1) =>
    db.deliverable.create({
      data: {
        workspaceId,
        taskId,
        kind: "LINK",
        url: `https://example.com/v${number}`,
        version: number,
        addedById: neha.membershipId,
        createdAt: LATE,
        sharedAt: LATE,
      },
    });
  return { workspaceId, client, admin, neha, anita, task, version };
}

describe("a task's thread", () => {
  it("dates comments and history", async () => {
    const w = await world();
    const t = await w.task();
    await db.comment.create({
      data: {
        workspaceId: w.workspaceId,
        taskId: t.id,
        authorId: w.neha.membershipId,
        body: "Late one",
        createdAt: LATE,
      },
    });
    // The "Done" the decision below is about: its note is shown with that message.
    const done = await db.inboundMessage.create({
      data: {
        workspaceId: w.workspaceId,
        taskId: t.id,
        channel: "EMAIL",
        outcome: "REPORTED",
        reason: "reply_done",
        dedupeKey: hex(),
        senderHash: hex(),
        receivedAt: LATE,
      },
    });
    const entry = {
      workspaceId: w.workspaceId,
      entityType: "task",
      entityId: t.id,
      actorId: w.admin.membershipId,
      createdAt: LATE,
    };
    await db.activityEntry.createMany({
      data: [
        { ...entry, field: "dueDate", oldValue: "2026-12-07", newValue: "2026-12-08", source: "EMAIL" },
        {
          ...entry,
          field: DECISION_FIELD,
          source: "APP",
          sourceMessageId: done.id,
          ...decisionValues({
            decision: "confirmed",
            reporterId: w.neha.membershipId,
            reportedAt: new Date("2026-12-08T18:29:00Z"),
            note: null,
          }),
        },
      ],
    });
    expect((await getComments(w.admin, t.key, undefined, db))!.comments[0].at).toBe(SHOWN);

    const { entries } = (await getHistory(w.admin, t.key, undefined, db))!;
    expect(entries.map((one) => one.at)).toEqual([SHOWN, SHOWN]);
    const words = JSON.stringify(entries);
    expect(words).toContain(`reported 8 Dec 2026, 23:59 · confirmed ${SHOWN}`);
    // The two due dates of the change are calendar days.
    expect(words).toContain("7 Dec 2026");
    expect(words).toContain("8 Dec 2026");

    // The header's "changed by email": the time is local, the old date is not moved.
    const view = (await getTask(w.admin, t.key, db))!;
    expect(view.dueByEmail).toEqual({ was: "7 Dec 2026", at: SHOWN, via: "EMAIL" });
  });

  it("dates a reported done everywhere it is shown, and leaves the due date", async () => {
    const w = await world();
    const t = await w.task();
    await db.task.update({
      where: { id: t.id },
      data: { reportedDoneAt: LATE, reportedDoneById: w.neha.membershipId, reportedDoneVia: "WHATSAPP" },
    });
    expect((await getTask(w.admin, t.key, db))!.reportedDone).toMatchObject({ at: SHOWN });
    expect((await getReportView(w.admin, t.key, db))!.reportedAt).toBe(SHOWN);
    const [row] = (await listTasks(w.admin, {}, db))!.rows;
    expect(row.reportedDone).toMatchObject({ at: SHOWN });
    expect(row.due).toBe("8 Dec");
    const [asked] = (await getWorkSection(w.admin, "confirm", NOW, db))!.rows;
    expect(asked.reported).toMatchObject({ at: "9 Dec, 02:00" });
    expect(asked.due).toBe("8 Dec");
  });

  it("dates an email and a WhatsApp message it came from", async () => {
    const w = await world();
    const t = await w.task();
    const message = {
      workspaceId: w.workspaceId,
      taskId: t.id,
      receivedAt: LATE,
      senderHash: hex(),
      subject: "Banner",
      body: "Need 2 more days",
      sender: "Neha Iyer",
    };
    await db.inboundMessage.create({
      data: { ...message, channel: "EMAIL", outcome: "CREATED", dedupeKey: hex() },
    });
    const source = await getEmailSource(w.admin, t.key, db);
    expect(source).toMatchObject({ status: "ok", source: { received: SHOWN } });
    expect(await getOriginal(w.admin, t.key, db)).toMatchObject({
      status: "ok",
      original: { received: SHOWN },
    });
    for (const channel of ["EMAIL", "WHATSAPP"] as const) {
      const reply = await db.inboundMessage.create({
        data: { ...message, channel, outcome: "UPDATED", reason: "reply_due:2", dedupeKey: hex() },
      });
      expect(await getReply(w.admin, t.key, reply.id, db)).toMatchObject({
        status: "ok",
        reply: { channel, received: SHOWN },
      });
    }
  });

  it("dates a finished subtask by its local day, and its due date as stored", async () => {
    const w = await world();
    const parent = await w.task();
    await w.task({ parentId: parent.id, status: "Completed", changedAt: LATE });
    const [row] = (await getSubtasks(w.admin, parent.key, db))!.items;
    expect(row).toMatchObject({ doneOn: "9 Dec", due: "Tue 8 Dec" });
  });
});

describe("deliverables and client approvals", () => {
  it("dates a version, a waiting request, its messages and the planned reminder", async () => {
    const w = await world();
    const t = await w.task({ status: "Waiting for client" });
    const sent = await w.version(t.id);
    const approval = await db.approval.create({
      data: {
        workspaceId: w.workspaceId,
        taskId: t.id,
        deliverableId: sent.id,
        requestedById: w.neha.membershipId,
        requestedAt: LATE,
      },
    });
    await db.approvalMessage.create({
      data: {
        workspaceId: w.workspaceId,
        approvalId: approval.id,
        membershipId: w.anita.membershipId,
        channel: "EMAIL",
        outboxId: hex(),
        createdAt: LATE,
        retriedAt: new Date("2026-12-09T18:30:00Z"),
      },
    });
    const [version] = (await getDeliverable(w.admin, t.key, db))!.versions;
    expect(version).toMatchObject({
      addedAt: SHOWN,
      sharedAt: SHOWN,
      sharedOn: "9 Dec 2026",
      decision: { status: "pending", sentAt: SHOWN },
    });
    expect((await getClientApproval(w.admin, t.key, db))!.pending).toMatchObject({ since: "9 Dec" });
    // The link lasts 14 days: until 22 Dec 20:30 UTC, which is 23 Dec here.
    expect(await getSentMessages(w.admin, t.key, db, NOW)).toMatchObject({
      sentAt: SHOWN,
      expires: "23 Dec 2026",
      retriedAt: "10 Dec 2026, 00:00",
    });
    // 48 hours on: Thu 10 Dec 20:30 UTC, which is Fri 11 Dec here.
    expect(JSON.stringify(await getReminder(w.admin, t.key, db))).toContain("Fri 11 Dec 2026");
  });

  it("dates a decision and a withdrawn request", async () => {
    const w = await world();
    const decided = await w.task();
    const withdrawn = await w.task();
    const base = { workspaceId: w.workspaceId, requestedById: w.neha.membershipId, requestedAt: LATE };
    await db.approval.create({
      data: {
        ...base,
        taskId: decided.id,
        deliverableId: (await w.version(decided.id)).id,
        status: "APPROVED",
        decidedById: w.anita.membershipId,
        decidedAt: new Date("2026-12-31T18:30:00Z"),
        decidedVia: "PORTAL",
        settledAt: new Date("2026-12-31T18:30:00Z"),
      },
    });
    const gone = await db.approval.create({
      data: {
        ...base,
        taskId: withdrawn.id,
        deliverableId: (await w.version(withdrawn.id)).id,
        status: "SUPERSEDED",
        settledAt: LATE,
      },
    });
    await db.approvalMessage.create({
      data: {
        workspaceId: w.workspaceId,
        approvalId: gone.id,
        membershipId: w.anita.membershipId,
        channel: "EMAIL",
        outboxId: hex(),
      },
    });
    expect((await getClientApproval(w.admin, decided.key, db))!.decided).toMatchObject({
      sentAt: SHOWN,
      at: "1 Jan 2027, 00:00",
    });
    expect((await getDeliverable(w.admin, decided.key, db))!.versions[0].decision).toMatchObject({
      status: "approved",
      at: "1 Jan 2027, 00:00",
    });
    expect((await getClientApproval(w.admin, withdrawn.key, db))!.closed).toMatchObject({
      status: "Withdrawn on Wed 9 Dec",
      sentAt: SHOWN,
    });
  });
});

describe("settings a task shows", () => {
  it("dates an archived field, a stopped rule and the template notice", async () => {
    const w = await world();
    const t = await w.task();
    const field = await db.customField.create({
      data: {
        workspaceId: w.workspaceId,
        name: "Shoot day",
        type: "DATE",
        position: 1,
        archivedAt: LATE,
        archivedById: w.admin.membershipId,
      },
    });
    await db.customFieldValue.create({
      data: { workspaceId: w.workspaceId, taskId: t.id, fieldId: field.id, dateValue: DUE },
    });
    const panel = await getCustomPanel(w.admin, t.key, db);
    if (panel?.status !== "ok") throw new Error("no panel");
    expect(panel.archived[0].archived?.on).toBe("Wed 9 Dec 2026");
    // The field's own value is a calendar day.
    expect(JSON.stringify(panel.archived[0].value)).toContain("8 Dec 2026");

    const rule = await db.recurrenceRule.create({
      data: {
        workspaceId: w.workspaceId,
        title: `Rule ${hex()}`,
        clientId: w.client.id,
        ownerId: w.neha.membershipId,
        createdById: w.admin.membershipId,
        freq: "DAILY",
        weekdays: [],
        checklist: [],
        startDate: DUE,
        createdAt: LATE,
        stoppedAt: LATE,
        stoppedById: w.admin.membershipId,
      },
    });
    const page = (await getRulePage(w.admin, rule.id, NOW, db))!;
    expect(page).toMatchObject({
      createdOn: "9 Dec 2026",
      stopped: { on: "Wed 9 Dec 2026" },
      starts: "Tue 8 Dec 2026",
    });

    await db.modeNotice.create({
      data: {
        workspaceId: w.workspaceId,
        membershipId: w.admin.membershipId,
        templateId: "t",
        templateName: "Agency",
        fieldCount: 1,
        createdAt: LATE,
      },
    });
    expect((await getModeNotice(w.admin, "Studio", db))!.text).toContain("on Wed 9 Dec.");
  });
});

describe("an invitation that is sent again", () => {
  it("names the local day its link ends", async () => {
    const w = await world();
    const email = `${hex()}@example.test`;
    // 20:30 UTC three days from now: always the day after that, in India.
    const day = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
    const expires = new Date(`${day}T20:30:00Z`);
    await db.invitation.create({
      data: {
        workspaceId: w.workspaceId,
        email,
        role: "MEMBER",
        tokenHash: hex(),
        invitedById: w.admin.membershipId,
        expires,
      },
    });
    vi.stubEnv("AUTH_SECRET", "s".repeat(40));
    vi.stubEnv("AUTH_URL", "http://app.example.test");
    vi.stubEnv("EMAIL_PROVIDER", "fake");
    try {
      await (await prepareSignInLink(email, db))();
    } finally {
      vi.unstubAllEnvs();
    }
    const [mail] = await db.outboundEmail.findMany({ where: { to: email } });
    const next = new Date(new Date(`${day}T00:00:00Z`).getTime() + 86_400_000);
    const months = ["January", "February", "March", "April", "May", "June", "July", "August"];
    months.push("September", "October", "November", "December");
    expect(mail.body).toContain(
      `expires on ${next.getUTCDate()} ${months[next.getUTCMonth()]}.`,
    );
  });
});
