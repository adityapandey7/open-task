// The one approval reminder and the alert to the account manager (S46).
//
// The job `approval.reminder` (queued by S42 when a request is sent, due 48
// hours later) re-checks that the request still waits, that the task is still
// shared with that client, and who is still active. If so it mints a fresh link
// for each active client user, queues their email (and WhatsApp for those who
// opted in) and an email-only alert for the assigned Managers (else the Admins).
//
// It is idempotent. Taking the reminder up is one conditional write
// (`approvals.claimReminder`) in the same transaction that queues every message
// and writes the History rows, so a crash or a retry never makes a second set,
// and two runners cannot both queue it. Delivery comes after that commit and
// only ever claims outbox rows that are not yet sent; a delivery that failed is
// tried again by the job's own retries, and the History is told once per
// outcome (`ApprovalMessage.loggedState`). No Next.js imports.
import { approvalLinkExpiry } from "../../lib/approval-link";
import {
  approvalReminderKey,
  approvalReminderRunAt,
} from "../../lib/approval-message";
import {
  alertEmail,
  ALERT_FIELD,
  askedOn,
  clockTime,
  joinNames,
  reminderEmail,
  reminderWhatsApp,
  REMINDER_FIELD,
  weekdayTime,
  type AlertLog,
  type ReminderLog,
  type Words,
} from "../../lib/approval-reminder";
import { MAX_ATTEMPTS } from "../../lib/jobs";
import { taskKey } from "../../lib/task";
import { approvalLinkUrl, mintApprovalLink } from "../auth/approval-link-mint";
import { appOrigin } from "../auth/config";
import {
  forWorkspace,
  type ApprovalMessageRecord,
  type NewActivity,
  type NewApprovalMessage,
  type ReminderFacts,
  type ScopedData,
  type WorkspaceData,
} from "../data";
import {
  emailStatuses,
  retryEmail,
  type EmailDependencies,
} from "../email";
import { jobProgress, type JobHandler } from "../jobs";
import { can } from "../policy/permissions";
import {
  retryWhatsApp,
  whatsAppStatuses,
  type WhatsAppDependencies,
} from "../whatsapp";
import type { Db, WorkActor } from "./actor";
import { findVisibleTask } from "./tasks";

/** How delivery is done; tests pass fakes. Without them the configured ones. */
export interface ReminderDeps {
  email?: EmailDependencies;
  whatsapp?: WhatsAppDependencies;
}

const named = (person: { name: string | null; email: string }) =>
  person.name?.trim() || person.email;

/** The file name, or the host of a link: what the client already sees. */
function fileLabel(deliverable: ReminderFacts["deliverable"]): string {
  if (deliverable.kind === "LINK" && deliverable.url) {
    try {
      return new URL(deliverable.url).host;
    } catch {
      return deliverable.url;
    }
  }
  return deliverable.fileName ?? "the file";
}

const logEntry = (
  facts: ReminderFacts,
  field: string,
  value: ReminderLog | AlertLog,
  at: Date,
): NewActivity => ({
  entityType: "task",
  entityId: facts.task.id,
  actorId: facts.requestedById,
  source: "AUTOMATIC",
  field,
  oldValue: null,
  newValue: JSON.stringify(value),
  createdAt: at,
});

/**
 * Phase one, one transaction: decide whether anything is sent, and if so queue
 * every message. Returns quietly, writing nothing, for a request that was
 * decided, withdrawn or replaced, or whose reminder was already taken up.
 */
async function takeUp(
  data: WorkspaceData,
  approvalId: string,
  now: Date,
): Promise<void> {
  await data.transaction(async (tx) => {
    const facts = await tx.approvals.reminderFacts(approvalId);
    if (!facts || facts.status !== "PENDING" || facts.reminderHandledAt !== null) {
      return;
    }
    // From here only one run can ever queue this request's reminder.
    if (!(await tx.approvals.claimReminder(facts.id, now))) return;
    await queue(tx, facts, now);
  });
}

async function queue(
  tx: ScopedData,
  facts: ReminderFacts,
  now: Date,
): Promise<void> {
  const { task } = facts;
  const clientId = task.visibility === "SHARED" ? task.clientId : null;
  const company = clientId ? (await tx.clients.get(clientId)).name : "this client";
  const nobody = () =>
    tx.activity.append([
      logEntry(facts, REMINDER_FIELD, { k: "none", company }, now),
    ]);
  if (!clientId) return nobody();

  // The same lock order as sending: their access is held until this ends, so
  // that nobody is deactivated between the check and the message.
  const everyone = await tx.members.requestRecipients(clientId);
  const held = new Set<string>();
  for (const person of [...everyone].sort((a, b) => (a.id < b.id ? -1 : 1))) {
    if (person.deactivatedAt !== null) continue;
    const current = await tx.members.hold(person.id);
    if (current && current.deactivatedAt === null) held.add(person.id);
  }
  const active = everyone.filter((person) => held.has(person.id));

  const agency = (await tx.workspace.get()).name;
  const messages: NewApprovalMessage[] = [];
  const reminded: { id: string; name: string }[] = [];
  for (const person of active) {
    const token = await mintApprovalLink(
      tx,
      { approvalId: facts.id, membershipId: person.id },
      now,
      // The link ends with the request's own 14 days, not 14 more.
      approvalLinkExpiry(facts.requestedAt),
    );
    if (token === null) continue;
    const message = {
      agency,
      recipientName: person.name,
      company,
      taskKey: taskKey(task.number),
      taskTitle: task.title,
      version: facts.deliverable.version,
      file: fileLabel(facts.deliverable),
      askedAt: facts.requestedAt,
      expiresAt: approvalLinkExpiry(facts.requestedAt),
      url: approvalLinkUrl(token),
    };
    const { subject, body } = reminderEmail(message);
    messages.push({
      approvalId: facts.id,
      membershipId: person.id,
      channel: "EMAIL",
      kind: "REMINDER",
      outboxId: await tx.outbox.email({ to: person.email, subject, body }),
      skippedReason: null,
      createdAt: now,
    });
    // The sender checks consent again when it delivers. Someone who has not
    // opted in simply gets no WhatsApp message and no record of one.
    if (person.whatsapp) {
      messages.push({
        approvalId: facts.id,
        membershipId: person.id,
        channel: "WHATSAPP",
        kind: "REMINDER",
        outboxId: await tx.outbox.whatsapp({
          userId: person.userId,
          template: "approval_reminder",
          params: reminderWhatsApp(message),
        }),
        skippedReason: null,
        createdAt: now,
      });
    }
    reminded.push({ id: person.id, name: named(person) });
  }
  if (reminded.length === 0) return nobody();

  // Someone who was sent the request and has since lost access is told in the
  // History, so that a missing recipient does not look like a bug.
  const requested = new Set(
    (await tx.approvalMessages.listFor(facts.id, ["REQUEST"])).map(
      (message) => message.membershipId,
    ),
  );
  const entries: NewActivity[] = [];
  for (const person of everyone) {
    if (held.has(person.id) || !requested.has(person.id)) continue;
    messages.push({
      approvalId: facts.id,
      membershipId: person.id,
      channel: "EMAIL",
      kind: "REMINDER",
      outboxId: null,
      skippedReason: "deactivated",
      createdAt: now,
    });
    entries.push(logEntry(facts, REMINDER_FIELD, { k: "skipped", id: person.id }, now));
  }

  // The alert: the client's assigned active Managers, else the active Admins.
  const people = await tx.members.people();
  const managers = (await tx.clients.get(clientId)).managers.filter(
    (manager) => manager.role === "MANAGER" && manager.deactivatedAt === null,
  );
  const toAdmin = managers.length === 0;
  const alerted = toAdmin
    ? people
        .filter((person) => person.role === "ADMIN" && person.deactivatedAt === null)
        .map((person) => ({ id: person.id, name: person.name, email: person.email }))
    : managers.map((manager) => ({
        id: manager.membershipId,
        name: manager.name,
        email: manager.email,
      }));
  const requester = people.find((person) => person.id === facts.requestedById);
  const taskUrl = new URL(`/tasks/${taskKey(task.number)}`, appOrigin()).toString();
  for (const person of alerted) {
    const { subject, body } = alertEmail({
      recipientName: person.name,
      company,
      taskKey: taskKey(task.number),
      taskTitle: task.title,
      version: facts.deliverable.version,
      file: fileLabel(facts.deliverable),
      askedAt: facts.requestedAt,
      requestedBy: requester ? named(requester) : "a team member",
      remindedAt: now,
      reminded: reminded.map((one) => one.name),
      taskUrl,
      toAdmin,
    });
    messages.push({
      approvalId: facts.id,
      membershipId: person.id,
      channel: "EMAIL",
      kind: "ALERT",
      outboxId: await tx.outbox.email({ to: person.email, subject, body }),
      skippedReason: null,
      createdAt: now,
    });
  }
  await tx.approvalMessages.create(messages);
  if (entries.length > 0) await tx.activity.append(entries);
}

/**
 * Phase two and three: deliver what is queued and not yet sent, then tell the
 * History once about each outcome. Throws if something still failed, so that
 * the runner tries again later (at most `MAX_ATTEMPTS` times in all).
 */
async function settle(
  data: WorkspaceData,
  approvalId: string,
  attempt: number,
  now: Date,
  db: Db,
  deps: ReminderDeps,
  workspaceId: string,
): Promise<void> {
  const messages = (
    await data.approvalMessages.listFor(approvalId, ["REMINDER", "ALERT"])
  ).filter((message) => message.outboxId !== null);
  if (messages.length === 0) return;

  // An outbox row already sent is not claimable: this never sends it twice.
  await Promise.all(
    messages.map((message) =>
      message.channel === "EMAIL"
        ? retryEmail(message.outboxId!, { db, ...deps.email })
        : retryWhatsApp(message.outboxId!, { db, ...deps.whatsapp }),
    ),
  );

  const [emails, chats] = await Promise.all([
    emailStatuses(
      messages.flatMap((m) => (m.channel === "EMAIL" ? [m.outboxId!] : [])),
      workspaceId,
      { db },
    ),
    whatsAppStatuses(
      messages.flatMap((m) => (m.channel === "WHATSAPP" ? [m.outboxId!] : [])),
      workspaceId,
      { db },
    ),
  ]);
  const statusOf = (message: ApprovalMessageRecord) =>
    (message.channel === "EMAIL" ? emails : chats).get(message.outboxId!);

  const facts = await data.approvals.reminderFacts(approvalId);
  if (!facts) return;
  const company = facts.task.clientId
    ? (await data.clients.get(facts.task.clientId)).name
    : "this client";
  const failedState = `failed:${attempt}`;
  const final = attempt >= MAX_ATTEMPTS;

  await data.transaction(async (tx) => {
    const sent = { email: [] as string[], whatsapp: [] as string[], alert: [] as string[] };
    const entries: NewActivity[] = [];
    const failures: NewActivity[] = [];
    for (const message of messages) {
      const status = statusOf(message);
      if (status === "SENT" && message.loggedState !== "sent") {
        if (!(await tx.approvalMessages.markLogged(message.id, message.loggedState, "sent"))) {
          continue;
        }
        if (message.kind === "ALERT") sent.alert.push(message.membershipId);
        else if (message.channel === "EMAIL") sent.email.push(message.membershipId);
        else sent.whatsapp.push(message.membershipId);
      } else if (status === "FAILED" && message.loggedState !== failedState) {
        if (!(await tx.approvalMessages.markLogged(message.id, message.loggedState, failedState))) {
          continue;
        }
        failures.push(
          message.kind === "ALERT"
            ? logEntry(facts, ALERT_FIELD, { k: "failed", id: message.membershipId, attempt, final }, now)
            : logEntry(
                facts,
                REMINDER_FIELD,
                {
                  k: "failed",
                  channel: message.channel === "EMAIL" ? "email" : "whatsapp",
                  id: message.membershipId,
                  attempt,
                  final,
                },
                now,
              ),
        );
      }
    }
    // The people reminded come first, then the alert, so the newest line on
    // the page is the alert, as in the mockup.
    if (sent.email.length + sent.whatsapp.length > 0) {
      entries.push(
        logEntry(facts, REMINDER_FIELD, { k: "sent", email: sent.email, whatsapp: sent.whatsapp }, now),
      );
    }
    entries.push(...failures);
    if (sent.alert.length > 0) {
      entries.push(
        logEntry(facts, ALERT_FIELD, { k: "sent", ids: sent.alert, company }, now),
      );
    }
    if (entries.length > 0) await tx.activity.append(entries);
  });

  const stillFailing = messages.filter((message) => statusOf(message) === "FAILED");
  if (stillFailing.length > 0) {
    throw new Error(
      `${stillFailing.length} reminder ${stillFailing.length === 1 ? "message" : "messages"} could not be delivered (attempt ${attempt} of ${MAX_ATTEMPTS}).`,
    );
  }
}

/**
 * The handler of `approval.reminder`. `deps` is for tests: the fake providers.
 */
export function approvalReminderHandler(deps: ReminderDeps = {}): JobHandler {
  return async (job, { now, db }) => {
    const approvalId = (job.payload as { approvalId?: unknown } | null)?.approvalId;
    // A job without them can never succeed: finish it rather than retry it.
    if (typeof approvalId !== "string" || !job.workspaceId) return;
    const data = forWorkspace({ workspaceId: job.workspaceId }, db);
    await takeUp(data, approvalId, now);
    await settle(data, approvalId, job.attempts, now, db, deps, job.workspaceId);
  };
}

// ---- What the staff see (the "Reminder" block of the Client approval panel) ----

/** One sentence of the block, and whether it is the quieter kind. */
export interface ReminderLine {
  words: Words;
  muted?: boolean;
}

export interface ReminderRow {
  /** A message of the reminder. */
  id: string;
  name: string;
  /** "Email, Fri 11 Dec 05:00 UTC" and what went wrong, if anything. */
  detail: string;
  /** Never colour alone: the label says it too. */
  tone: "ok" | "warn" | "bad" | "plain";
  label: string;
}

export interface ReminderView {
  approvalId: string;
  lead: ReminderLine[];
  groups: { title: string; rows: ReminderRow[] }[];
  foot: ReminderLine[];
}

const NO_MORE: ReminderLine = { words: ["No more reminders will be sent."], muted: true };

/**
 * The Reminder block for the task's latest request: when the reminder is
 * planned, what was sent to whom, or why none was. Only for an Admin or the
 * client's Manager, as for "what was sent"; a request made before messages
 * existed has none. Never a phone number, and nothing of who opted in beyond
 * the messages that were actually sent.
 */
export async function getReminder(
  actor: WorkActor,
  key: unknown,
  db?: Db,
): Promise<ReminderView | null> {
  const data = forWorkspace(actor, db);
  const found = await findVisibleTask(actor, key, data);
  if (!found || !can(actor, "approval.send", found.facts)) return null;
  const [latest] = await data.approvals.onTask(found.task.id);
  if (!latest) return null;
  const requests = await data.approvalMessages.listFor(latest.id, ["REQUEST"]);
  if (requests.length === 0) return null;
  const facts = await data.approvals.reminderFacts(latest.id);
  if (!facts) return null;
  const company = found.task.client?.name ?? "the client";
  const sent = await data.approvalMessages.listFor(latest.id, ["REMINDER", "ALERT"]);
  const view: ReminderView = { approvalId: latest.id, lead: [], groups: [], foot: [] };

  if (sent.length > 0) {
    return { ...view, ...(await sentBlock(data, actor.workspaceId, db, latest.id, sent, company)) };
  }
  if (facts.status === "PENDING") {
    if (facts.reminderHandledAt !== null) {
      return {
        ...view,
        lead: [
          {
            words: [{ strong: "No reminder was sent." }, ` Everyone at ${company} who could decide has been deactivated.`],
          },
          {
            words: ["Withdraw this request, or ask an Admin to invite a client user and send the version again."],
            muted: true,
          },
        ],
      };
    }
    return { ...view, lead: await planned(data, facts, found.task.client, company) };
  }
  if (facts.status === "SUPERSEDED") {
    return {
      ...view,
      lead: [
        {
          words:
            facts.supersededByVersion !== null
              ? [
                  `No reminder was sent for version ${facts.deliverable.version}: it was replaced by version ${facts.supersededByVersion}.`,
                ]
              : ["No reminder was sent: the request was withdrawn."],
        },
        ...(facts.supersededByVersion !== null ? [] : [NO_MORE]),
      ],
    };
  }
  return {
    ...view,
    lead: [
      { words: ["No reminder was sent: the request was decided before it was due."] },
      NO_MORE,
    ],
  };
}

type TaskClient = { id: string; name: string; managerIds: string[] } | null;

/** Before the job has run: when it will, and who is told. */
async function planned(
  data: WorkspaceData,
  facts: ReminderFacts,
  client: TaskClient,
  company: string,
): Promise<ReminderLine[]> {
  const due = approvalReminderRunAt(facts.requestedAt);
  const managers = client
    ? (await data.clients.get(client.id)).managers.filter(
        (manager) => manager.role === "MANAGER" && manager.deactivatedAt === null,
      )
    : [];
  let alerted: string;
  if (managers.length > 0) {
    const names = managers.map((manager) => named(manager));
    alerted =
      managers.length === 1
        ? `${names[0]}, the assigned Manager, is alerted by email at the same time.`
        : `${joinNames(names)}, the assigned Managers, are alerted by email at the same time.`;
  } else {
    const admins = (await data.members.people()).filter(
      (person) => person.role === "ADMIN" && person.deactivatedAt === null,
    );
    alerted = `No Manager is assigned to ${company}, so ${admins.length === 1 ? "the Admin is" : "the Admins are"} alerted by email instead.`;
  }
  return [
    {
      words: [
        "One reminder is planned for ",
        { strong: askedOn(due) },
        ", 2 days after the request, if nobody has decided by then.",
      ],
    },
    {
      words: [`It goes to every active client user at ${company}. ${alerted}`],
      muted: true,
    },
  ];
}

async function sentBlock(
  data: WorkspaceData,
  workspaceId: string,
  db: Db,
  approvalId: string,
  sent: ApprovalMessageRecord[],
  company: string,
): Promise<Pick<ReminderView, "lead" | "groups" | "foot">> {
  const real = sent.filter((message) => message.outboxId !== null);
  const [emails, chats] = await Promise.all([
    emailStatuses(
      real.flatMap((m) => (m.channel === "EMAIL" ? [m.outboxId!] : [])),
      workspaceId,
      { db },
    ),
    whatsAppStatuses(
      real.flatMap((m) => (m.channel === "WHATSAPP" ? [m.outboxId!] : [])),
      workspaceId,
      { db },
    ),
  ]);
  const job = await jobProgress(workspaceId, approvalReminderKey(approvalId), db);
  const gaveUp = job !== null && (job.status === "FAILED" || job.attempts >= MAX_ATTEMPTS);

  const clientRows: ReminderRow[] = [];
  const alertRows: ReminderRow[] = [];
  const failedNames = new Set<string>();
  let alertFailed = false;
  let retrying = false;
  let pending = false;
  let toAdmin = false;
  for (const message of sent) {
    const name = named(message.recipient);
    const alert = message.kind === "ALERT";
    const row = { id: message.id, name };
    const channel = message.channel === "EMAIL" ? "Email" : "WhatsApp";
    const who = alert ? (message.recipient.role === "ADMIN" ? "Admin" : "Manager") : channel;
    if (alert && message.recipient.role === "ADMIN") toAdmin = true;
    const target = alert ? alertRows : clientRows;
    if (message.skippedReason === "deactivated") {
      target.push({ ...row, detail: "Deactivated before the reminder. Nothing sent.", tone: "plain", label: "Skipped" });
      continue;
    }
    const status = (message.channel === "EMAIL" ? emails : chats).get(message.outboxId!);
    if (status === "SENT") {
      target.push({ ...row, detail: `${who}, ${weekdayTime(message.createdAt)}`, tone: "ok", label: "Sent" });
    } else if (status === "FAILED") {
      if (alert) alertFailed = true;
      else failedNames.add(name);
      if (gaveUp) {
        target.push({ ...row, detail: `${who}: could not be delivered after ${MAX_ATTEMPTS} attempts`, tone: "bad", label: "Not delivered" });
      } else {
        retrying = true;
        const service = message.channel === "EMAIL" ? "the email service" : "the WhatsApp service";
        target.push({
          ...row,
          detail: `${who}: ${service} did not accept it. Attempt ${job?.attempts ?? 1} of ${MAX_ATTEMPTS}${job ? `, next try about ${clockTime(job.runAt)}` : ""}`,
          tone: "warn",
          label: "Failed, retrying",
        });
      }
    } else if (status === "SKIPPED") {
      // Consent was withdrawn after it was queued: nothing was sent, and
      // nothing says who had opted in.
    } else {
      pending = true;
      target.push({ ...row, detail: who, tone: "plain", label: "Sending" });
    }
  }

  const foot: ReminderLine[] = [];
  if (gaveUp && (failedNames.size > 0 || alertFailed)) {
    const names = [...failedNames];
    foot.push({
      words: [
        { strong: "No more attempts." },
        ...(names.length > 0
          ? [` Contact ${joinNames(names)} another way, or ask an Admin to check the address.`]
          : []),
        ...(alertFailed
          ? [" If the alert failed too, nobody on the team was told by email: check this task yourself."]
          : []),
      ],
      muted: true,
    });
  } else if (retrying) {
    foot.push({
      words: ["The system retries by itself. A retry does not send a second reminder to people it already reached."],
      muted: true,
    });
  } else if (!pending) {
    if (toAdmin) {
      foot.push({
        words: [
          `No Manager is assigned to ${company}, so the ${alertRows.length === 1 ? "Admin was" : "Admins were"} alerted instead.`,
        ],
        muted: true,
      });
    }
    foot.push(NO_MORE);
  }
  const groups: ReminderView["groups"] = [];
  if (clientRows.length > 0) groups.push({ title: "Client users", rows: clientRows });
  if (alertRows.length > 0) {
    groups.push({ title: "Account manager (email only)", rows: alertRows });
  }
  return { lead: [], groups, foot };
}
