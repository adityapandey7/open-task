// Delivers the instant messages of one stored notification (E07 S60), after the
// commit that queued them. The job `notify.deliver` is queued in the same
// transaction as the Notification row and the outbox rows (see instant.ts).
//
// Before anything goes out it asks again, as of now: is the person still here,
// not deactivated, not a Client, and still allowed to see the task (and, for a
// mention in an Internal comment, to read it)? If not, both messages end as
// SKIPPED and nothing is sent. The WhatsApp sender then checks the number and
// the opt-in once more, so consent withdrawn after queuing also ends SKIPPED.
//
// It is idempotent: an outbox row that is already sent, skipped or being sent
// by another runner cannot be claimed again, so a duplicate run or two runners
// send once. A message the provider refused makes the job fail so that the
// runner tries again later (at most `MAX_ATTEMPTS` times in all). No Next.js
// imports.
import { MAX_ATTEMPTS } from "../../lib/jobs";
import { forWorkspace } from "../data";
import { retryEmail, skipEmail, type EmailDependencies } from "../email";
import type { JobHandler } from "../jobs";
import {
  retryWhatsApp,
  skipWhatsApp,
  type WhatsAppDependencies,
} from "../whatsapp";
import { taskViewers } from "./visibility";

/** How delivery is done; tests pass fakes. Without them the configured ones. */
export interface DeliverDeps {
  email?: EmailDependencies;
  whatsapp?: WhatsAppDependencies;
}

const SKIPPED_NO_ACCESS = "skipped-no-access";

export function notifyDeliverHandler(deps: DeliverDeps = {}): JobHandler {
  return async (job, { db }) => {
    const payload = (job.payload ?? {}) as Record<string, unknown>;
    const { recipientId, taskId, emailId, whatsappId, internal } = payload;
    // A job without them can never succeed: finish it rather than retry it.
    if (
      !job.workspaceId ||
      typeof recipientId !== "string" ||
      typeof taskId !== "string"
    ) {
      return;
    }
    const emailRow = typeof emailId === "string" ? emailId : null;
    const chatRow = typeof whatsappId === "string" ? whatsappId : null;

    const viewers = await taskViewers(forWorkspace({ workspaceId: job.workspaceId }, db), taskId);
    const person = viewers?.person(recipientId);
    const allowed =
      !!viewers &&
      !!person &&
      person.role !== "CLIENT" &&
      person.deactivatedAt === null &&
      viewers.canSee(recipientId, internal === "1" ? "INTERNAL" : undefined);

    if (!allowed) {
      if (emailRow) await skipEmail(emailRow, SKIPPED_NO_ACCESS, { db });
      if (chatRow) await skipWhatsApp(chatRow, SKIPPED_NO_ACCESS, { db });
      return;
    }

    const [email, chat] = await Promise.all([
      emailRow ? retryEmail(emailRow, { db, ...deps.email }) : null,
      chatRow ? retryWhatsApp(chatRow, { db, ...deps.whatsapp }) : null,
    ]);
    const failed = [email, chat].filter((row) => row?.status === "FAILED").length;
    if (failed > 0) {
      throw new Error(
        `${failed} instant ${failed === 1 ? "message" : "messages"} could not be delivered (attempt ${job.attempts} of ${MAX_ATTEMPTS}).`,
      );
    }
  };
}
