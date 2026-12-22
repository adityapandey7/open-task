// The messages that ask a client to decide (S42): queued inside the send's
// transaction, delivered after it commits, and shown to the staff who may send.
// A rolled-back send therefore messages nobody. Tokens are made here and put
// only into the message; they are never logged or stored in the clear anywhere
// else. No phone number is read or returned. No Next.js imports.
import {
  approvalLinkExpiry,
} from "../../lib/approval-link";
import {
  APPROVAL_REMINDER_JOB,
  approvalReminderKey,
  approvalReminderRunAt,
  approvalRequestEmail,
  approvalRequestWhatsApp,
} from "../../lib/approval-message";
import { localFullDay, moment } from "../../lib/dates";
import { approvalLinkUrl, mintApprovalLink } from "../auth/approval-link-mint";
import {
  forWorkspace,
  type ApprovalMessageRecord,
  type NewApprovalMessage,
  type ScopedData,
} from "../data";
import {
  emailStatuses,
  retryEmail,
  type EmailDependencies,
} from "../email";
import { can } from "../policy/permissions";
import {
  retryWhatsApp,
  whatsAppStatuses,
  type WhatsAppDependencies,
} from "../whatsapp";
import type { Db, WorkActor } from "./actor";
import { findVisibleTask } from "./tasks";

/** How delivery is done; tests pass fakes. Without them the configured ones. */
export interface RequestDeps {
  email?: EmailDependencies;
  whatsapp?: WhatsAppDependencies;
  /** The clock for the link, the reminder and "sent at". */
  now?: Date;
}

/** Outbox rows made for one request, to be delivered after the commit. */
export interface QueuedRequest {
  emailIds: string[];
  whatsappIds: string[];
}

/**
 * Inside the send's transaction: one link per active client user, their email,
 * their WhatsApp message if they opted in (else a record that it was not sent
 * and why), and the one reminder job. Nothing is delivered here.
 */
export async function queueRequest(
  tx: ScopedData,
  request: {
    approvalId: string;
    clientId: string;
    company: string;
    agency: string;
    taskTitle: string;
    version: number;
    /** Membership ids of the client users the send has locked and found active. */
    activeIds: ReadonlySet<string>;
  },
  now: Date,
): Promise<QueuedRequest> {
  const queued: QueuedRequest = { emailIds: [], whatsappIds: [] };
  const messages: NewApprovalMessage[] = [];
  for (const person of await tx.members.requestRecipients(request.clientId)) {
    if (person.deactivatedAt !== null || !request.activeIds.has(person.id)) {
      continue;
    }
    const token = await mintApprovalLink(
      tx,
      { approvalId: request.approvalId, membershipId: person.id },
      now,
    );
    if (token === null) continue;
    const facts = {
      agency: request.agency,
      recipientName: person.name,
      company: request.company,
      taskTitle: request.taskTitle,
      version: request.version,
      url: approvalLinkUrl(token),
    };
    const { subject, body } = approvalRequestEmail(facts);
    const emailId = await tx.outbox.email({ to: person.email, subject, body });
    queued.emailIds.push(emailId);
    messages.push({
      approvalId: request.approvalId,
      membershipId: person.id,
      channel: "EMAIL",
      outboxId: emailId,
      skippedReason: null,
    });
    // The sender checks consent again when it delivers.
    if (person.whatsapp) {
      const whatsappId = await tx.outbox.whatsapp({
        userId: person.userId,
        template: "approval_request",
        params: approvalRequestWhatsApp(facts),
      });
      queued.whatsappIds.push(whatsappId);
      messages.push({
        approvalId: request.approvalId,
        membershipId: person.id,
        channel: "WHATSAPP",
        outboxId: whatsappId,
        skippedReason: null,
      });
    } else {
      messages.push({
        approvalId: request.approvalId,
        membershipId: person.id,
        channel: "WHATSAPP",
        outboxId: null,
        skippedReason: "no-consent",
      });
    }
  }
  await tx.approvalMessages.create(messages);
  await tx.outbox.job({
    kind: APPROVAL_REMINDER_JOB,
    dedupeKey: approvalReminderKey(request.approvalId),
    runAt: approvalReminderRunAt(now),
    payload: { approvalId: request.approvalId },
  });
  return queued;
}

/** What delivering a request came to, for the line after Send. */
export interface Delivery {
  emailsSent: number;
  whatsappSent: number;
  /** Messages that did not go out and can be retried. */
  failed: number;
}

/**
 * After the commit: delivers what was queued. A provider failure is recorded on
 * its row by the sender, not thrown; anything else leaves the row queued, which
 * the staff list shows and Retry can pick up.
 */
export async function deliverRequest(
  queued: QueuedRequest,
  db: Db | undefined,
  deps: RequestDeps = {},
): Promise<Delivery> {
  const delivery: Delivery = { emailsSent: 0, whatsappSent: 0, failed: 0 };
  const emailDeps = { db, ...deps.email };
  const whatsappDeps = { db, ...deps.whatsapp };
  await Promise.all([
    ...queued.emailIds.map(async (id) => {
      const row = await retryEmail(id, emailDeps).catch(() => null);
      if (row?.status === "SENT") delivery.emailsSent += 1;
      else delivery.failed += 1;
    }),
    ...queued.whatsappIds.map(async (id) => {
      const row = await retryWhatsApp(id, whatsappDeps).catch(() => null);
      if (row?.status === "SENT") delivery.whatsappSent += 1;
      // Consent withdrawn since it was queued: nothing to retry, not a failure.
      else if (row?.status !== "SKIPPED") delivery.failed += 1;
    }),
  ]);
  return delivery;
}

// ---- What the staff see ----

export type SentState = "sent" | "failed" | "queued" | "skipped";

export interface SentChannel {
  /** The message to retry. */
  id: string;
  state: SentState;
  /** Whether Retry is offered: it failed, or it has been queued for long. */
  retryable: boolean;
}

export interface SentPerson {
  /** Their membership id. */
  id: string;
  name: string;
  email: string;
  emailMessage: SentChannel | null;
  whatsapp: SentChannel | null;
}

export interface SentView {
  approvalId: string;
  /** Still waiting for the client: Retry is only offered then. */
  pending: boolean;
  /** "10 Dec 2026, 14:42" */
  sentAt: string;
  /** "24 Dec 2026" while the links work; null once the request is closed. */
  expires: string | null;
  /** The newest manual Retry, if any. */
  retriedAt: string | null;
  people: SentPerson[];
}

/** A message still queued after this long is treated as stuck. */
const STUCK_AFTER_MS = 2 * 60_000;

const named = (person: { name: string | null; email: string }) =>
  person.name?.trim() || person.email;

function stateOf(
  message: ApprovalMessageRecord,
  status: string | undefined,
): SentState {
  if (message.skippedReason !== null || status === "SKIPPED") return "skipped";
  if (status === "SENT") return "sent";
  if (status === "FAILED") return "failed";
  return "queued";
}

/**
 * What was sent for the task's latest request, for an Admin or the client's
 * Manager. Null if there is no such task for this actor or they may not send
 * it; a task never sent (and one sent before messages existed) has no people.
 */
export async function getSentMessages(
  actor: WorkActor,
  key: unknown,
  db?: Db,
  now: Date = new Date(),
): Promise<SentView | null> {
  const data = forWorkspace(actor, db);
  const found = await findVisibleTask(actor, key, data);
  if (!found || !can(actor, "approval.send", found.facts)) return null;
  const [latest] = await data.approvals.onTask(found.task.id);
  if (!latest) return null;
  // The reminder and the alert (S46) have their own block and no manual Retry.
  const messages = await data.approvalMessages.listFor(latest.id, ["REQUEST"]);
  const [emails, whatsapps] = await Promise.all([
    emailStatuses(
      messages.flatMap((m) => (m.channel === "EMAIL" && m.outboxId ? [m.outboxId] : [])),
      actor.workspaceId,
      { db },
    ),
    whatsAppStatuses(
      messages.flatMap((m) => (m.channel === "WHATSAPP" && m.outboxId ? [m.outboxId] : [])),
      actor.workspaceId,
      { db },
    ),
  ]);
  const pending = latest.status === "PENDING";
  const people = new Map<string, SentPerson>();
  for (const message of messages) {
    const status = message.outboxId
      ? (message.channel === "EMAIL" ? emails : whatsapps).get(message.outboxId)
      : undefined;
    const state = stateOf(message, status);
    const stuck =
      state === "queued" && now.getTime() - message.createdAt.getTime() > STUCK_AFTER_MS;
    const channel: SentChannel = {
      id: message.id,
      state,
      retryable: pending && message.outboxId !== null && (state === "failed" || stuck),
    };
    const person = people.get(message.membershipId) ?? {
      id: message.membershipId,
      name: named(message.recipient),
      email: message.recipient.email,
      emailMessage: null,
      whatsapp: null,
    };
    if (message.channel === "EMAIL") person.emailMessage = channel;
    else person.whatsapp = channel;
    people.set(message.membershipId, person);
  }
  const retried = messages
    .flatMap((m) => (m.retriedAt ? [m.retriedAt] : []))
    .sort((a, b) => b.getTime() - a.getTime())[0];
  return {
    approvalId: latest.id,
    pending,
    sentAt: moment(latest.requestedAt),
    expires: pending ? localFullDay(approvalLinkExpiry(latest.requestedAt)) : null,
    retriedAt: retried ? moment(retried) : null,
    people: [...people.values()],
  };
}

export type RetryOutcome =
  /** No such message for this actor, or they may not retry it. */
  | { status: "denied" }
  /** The request no longer waits, or there is nothing queued to retry. */
  | { status: "gone" }
  | {
      status: "ok";
      channel: "email" | "whatsapp";
      /** "unchanged": it was already sent, or another retry has it. */
      result: "sent" | "failed" | "skipped" | "unchanged";
      /** Who it was for, by name. */
      to: string;
    };

/**
 * Tries one failed or queued message again, for the same people who may send.
 * Delivery is claimed by one conditional write, so a double click, or a message
 * that already went out, never sends twice.
 */
export async function retryApprovalMessage(
  actor: WorkActor,
  key: unknown,
  messageId: unknown,
  db?: Db,
  deps: RequestDeps = {},
): Promise<RetryOutcome> {
  const data = forWorkspace(actor, db);
  const found = await findVisibleTask(actor, key, data);
  if (!found || !can(actor, "approval.send", found.facts)) {
    return { status: "denied" };
  }
  if (typeof messageId !== "string") return { status: "denied" };
  const message = await data.approvalMessages.find(messageId);
  if (
    !message ||
    message.kind !== "REQUEST" ||
    message.approval.taskId !== found.task.id
  ) {
    return { status: "denied" };
  }
  // A closed request's links are dead: a retry would send a link that fails.
  if (message.approval.status !== "PENDING" || message.outboxId === null) {
    return { status: "gone" };
  }
  const to = named(message.recipient);
  const now = deps.now ?? new Date();
  if (message.channel === "EMAIL") {
    const row = await retryEmail(message.outboxId, { db, ...deps.email });
    if (row) await data.approvalMessages.markRetried(message.id, now);
    return {
      status: "ok",
      channel: "email",
      to,
      result: !row ? "unchanged" : row.status === "SENT" ? "sent" : "failed",
    };
  }
  const row = await retryWhatsApp(message.outboxId, { db, ...deps.whatsapp });
  if (row) await data.approvalMessages.markRetried(message.id, now);
  return {
    status: "ok",
    channel: "whatsapp",
    to,
    result: !row
      ? "unchanged"
      : row.status === "SENT"
        ? "sent"
        : row.status === "SKIPPED"
          ? "skipped"
          : "failed",
  };
}
