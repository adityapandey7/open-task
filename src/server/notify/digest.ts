// The daily digest (E07 S61): one summary per person per workspace-local day,
// from 08:00 India time, of what is due today, overdue and (for Managers and
// Admins) waiting for their review. Two jobs:
//
// - `notify.digest` (one per person and day, scheduled by the tick) builds it
//   and queues the messages. The lines come from My Work's own queries, run as
//   the recipient, so they hold exactly the tasks that person may see. A day with
//   nothing to report queues and stores nothing. The messages, the entry in the
//   bell (S140) and the once-only record (a `notify.digest-send` job keyed
//   `digest:<membership>:<day>`) are written in one transaction, so two runners
//   or a retry make one set.
// - `notify.digest-send` delivers them after that commit, asking again whether
//   the person is still here and active. The WhatsApp sender checks the number and
//   the opt-in once more, so consent withdrawn after queuing ends SKIPPED.
//
// Clients get no digest. There is no reply-to-update. No Next.js imports.
import {
  digestMessage,
  MY_WORK_PATH,
  summaryKey,
  type DigestFacts,
} from "../../lib/digest";
import { MAX_ATTEMPTS } from "../../lib/jobs";
import {
  digestKey,
  NOTIFY_DIGEST_SEND_JOB,
} from "../../lib/notification";
import { NOTIFICATION_HEADER_NAME } from "../../lib/reply-token";
import { sectionsFor } from "../../lib/work-sections";
import { localToday } from "../../lib/work-day";
import { appOrigin } from "../auth/config";
import { forWorkspace, type Person } from "../data";
import { retryEmail, skipEmail, type EmailDependencies } from "../email";
import type { JobHandler } from "../jobs";
import { retryWhatsApp, skipWhatsApp, type WhatsAppDependencies } from "../whatsapp";
import type { Db, WorkActor } from "../work/actor";
import { getMyWork, getWorkSection } from "../work/my-work";
import { resolveChannels } from "./preferences";

/** How delivery is done; tests pass fakes. Without them the configured ones. */
export interface DigestDeps {
  email?: EmailDependencies;
  whatsapp?: WhatsAppDependencies;
}

const SKIPPED = "skipped-not-active";
/** Someone the digest is for: staff, still here, not deactivated. */
const eligible = (person: Person | undefined): person is Person =>
  !!person && person.role !== "CLIENT" && person.deactivatedAt === null;

/**
 * The lines of one person's day, as My Work shows them to that person. Null
 * when the role has no task list. The My Work queries hold at most 200 rows a
 * section, so a total never reads above that.
 */
export async function digestLines(
  actor: WorkActor,
  now: Date,
  db?: Db,
): Promise<Pick<DigestFacts, "due" | "overdue" | "waiting"> | null> {
  const work = await getMyWork(actor, now, db);
  if (!work) return null;
  const review = sectionsFor(actor.role).includes("review")
    ? await getWorkSection(actor, "review", now, db)
    : null;
  return {
    due: work.today
      .filter((row) => row.overdueDays === 0)
      .map((row) => ({
        key: row.key,
        title: row.title,
        client: row.client,
        priority: row.priority,
      })),
    overdue: work.today
      .filter((row) => row.overdueDays > 0)
      .map((row) => ({
        key: row.key,
        title: row.title,
        client: row.client,
        due: row.due,
        daysLate: row.overdueDays,
      })),
    waiting: (review?.rows ?? []).map((row) => ({
      key: row.key,
      title: row.title,
      client: row.client,
      owner: row.owner,
    })),
  };
}

class AlreadyQueued extends Error {}

/** Builds and queues one person's digest for the day. See the file comment. */
export function notifyDigestHandler(): JobHandler {
  return async (job, { now, db }) => {
    const { membershipId, day } = (job.payload ?? {}) as {
      membershipId?: unknown;
      day?: unknown;
    };
    // A job without them can never succeed: finish it rather than retry it.
    if (!job.workspaceId || typeof membershipId !== "string" || typeof day !== "string") {
      return;
    }
    const dayDate = new Date(`${day}T00:00:00Z`);
    if (Number.isNaN(dayDate.getTime())) return;
    // A digest is for its own morning: one that only runs the next day is dropped.
    if (localToday(now).getTime() !== dayDate.getTime()) return;

    const data = forWorkspace({ workspaceId: job.workspaceId }, db);
    const people = await data.members.people();
    const person = people.find((one) => one.id === membershipId);
    if (!eligible(person)) return;

    const actor: WorkActor = {
      workspaceId: job.workspaceId,
      membershipId,
      role: person.role,
    };
    const lines = await digestLines(actor, now, db);
    if (!lines) return;

    const [contact] = await data.members.contacts([membershipId]);
    if (!contact) return;
    const choices = (await resolveChannels(data, [membershipId], "DAILY_DIGEST")).get(
      membershipId,
    )!;
    const sendEmail = choices.EMAIL;
    // Only the person's choice here; the sender checks the opt-in again.
    const sendChat = choices.WHATSAPP && contact.whatsapp;
    const inApp = choices.IN_APP;
    if (!sendEmail && !sendChat && !inApp) return;

    const origin = appOrigin();
    const message = digestMessage({
      ...lines,
      recipientName: contact.name,
      workspaceName: (await data.workspace.get()).name,
      day: dayDate,
      myWorkUrl: new URL(MY_WORK_PATH, origin).toString(),
      settingsUrl: new URL("/profile#notifications", origin).toString(),
    });
    if (!message) return;

    try {
      await data.transaction(async (tx) => {
        const payload: Record<string, string> = { recipientId: membershipId };
        if (sendEmail) {
          payload.emailId = await tx.outbox.email({
            to: contact.email,
            subject: message.email.subject,
            body: message.email.body,
            // Marked as ours, so that a copy forwarded back is ignored (E10 S85).
            notification: {
              headers: { [NOTIFICATION_HEADER_NAME]: "digest" },
              messageId: null,
              taskId: null,
            },
          });
        }
        if (sendChat) {
          payload.whatsappId = await tx.outbox.whatsapp({
            userId: contact.userId,
            template: message.whatsapp.template,
            params: message.whatsapp.params,
          });
        }
        // The entry in the bell (S140). Its counts are of this moment, so its own
        // key could differ in a second run: the claim below is what stops that.
        if (inApp) {
          await tx.notifications.insertMany(
            [
              {
                recipientId: membershipId,
                event: "DAILY_DIGEST",
                taskId: null,
                actorId: null,
                dedupeKey: summaryKey(dayDate, message.counts),
              },
            ],
            now,
          );
        }
        // The once-only claim: the job exists for this person and day or it does not.
        const claimed = await tx.outbox.job({
          kind: NOTIFY_DIGEST_SEND_JOB,
          dedupeKey: digestKey(membershipId, dayDate),
          runAt: now,
          payload,
        });
        if (!claimed) throw new AlreadyQueued();
      });
    } catch (error) {
      // Another run got there first; its messages are the digest. Ours roll back.
      if (error instanceof AlreadyQueued) return;
      throw error;
    }
  };
}

/** Delivers the messages queued for one person's digest. See the file comment. */
export function notifyDigestSendHandler(deps: DigestDeps = {}): JobHandler {
  return async (job, { db }) => {
    const { recipientId, emailId, whatsappId } = (job.payload ?? {}) as Record<
      string,
      unknown
    >;
    if (!job.workspaceId || typeof recipientId !== "string") return;
    const emailRow = typeof emailId === "string" ? emailId : null;
    const chatRow = typeof whatsappId === "string" ? whatsappId : null;

    const people = await forWorkspace({ workspaceId: job.workspaceId }, db).members.people();
    if (!eligible(people.find((one) => one.id === recipientId))) {
      if (emailRow) await skipEmail(emailRow, SKIPPED, { db });
      if (chatRow) await skipWhatsApp(chatRow, SKIPPED, { db });
      return;
    }

    const [email, chat] = await Promise.all([
      emailRow ? retryEmail(emailRow, { db, ...deps.email }) : null,
      chatRow ? retryWhatsApp(chatRow, { db, ...deps.whatsapp }) : null,
    ]);
    const failed = [email, chat].filter((row) => row?.status === "FAILED").length;
    if (failed > 0) {
      throw new Error(
        `${failed} digest ${failed === 1 ? "message" : "messages"} could not be delivered (attempt ${job.attempts} of ${MAX_ATTEMPTS}).`,
      );
    }
  };
}
