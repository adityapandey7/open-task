// The WhatsApp due-date reminder (E10 S87): one message per task, sent from 08:00
// workspace time to the person who owns it. Two jobs, like the daily digest:
//
// - `notify.reminder` (one per workspace and local day, scheduled by the tick)
//   works out, for each person who has WhatsApp on and ticked "Due-date reminder",
//   which tasks they are reminded of this morning (open, owned, due today, and
//   tomorrow's too if they chose the morning before; not Done, Parked or Reported
//   done; at most five, in task-number order), queues one message for each and,
//   in the same transaction, the once-only `notify.reminder-send` job keyed
//   `reminder:<membership>:<day>`. Two runners or a retry queue one set.
// - `notify.reminder-send` delivers one person's messages one after the other, in
//   order, after that commit. It asks again whether the person is still here and
//   active, and whether each task is still open; the WhatsApp sender checks the
//   number and the opt-in once more, so an opt-out stops a queued message.
//
// Nothing is said to a person who is not reminded: no message, no notification,
// no History entry. Clients get no reminders. No Next.js imports.
import { MAX_ATTEMPTS } from "../../lib/jobs";
import { resolveChoices } from "../../lib/notification-prefs";
import {
  NOTIFY_REMINDER_SEND_JOB,
  remindersFor,
  reminderMessage,
  reminderSendKey,
  type ReminderCandidate,
} from "../../lib/reminder-message";
import { addDays, localToday } from "../../lib/work-day";
import { taskKey } from "../../lib/task";
import { appOrigin } from "../auth/config";
import { forWorkspace, type Person } from "../data";
import type { JobHandler } from "../jobs";
import { retryWhatsApp, skipWhatsApp, type WhatsAppDependencies } from "../whatsapp";

/** How delivery is done; tests pass fakes. Without them the configured ones. */
export interface ReminderSendDeps {
  whatsapp?: WhatsAppDependencies;
}

const SKIPPED_PERSON = "skipped-not-active";
const SKIPPED_TASK = "skipped-task-closed";

const eligible = (person: Person | undefined): person is Person =>
  !!person && person.role !== "CLIENT" && person.deactivatedAt === null;

class AlreadyQueued extends Error {}

/** Works out and queues the day's reminders of one workspace. See the file comment. */
export function notifyReminderHandler(): JobHandler {
  return async (job, { now, db }) => {
    // A job without a workspace can never succeed: finish it rather than retry it.
    if (!job.workspaceId) return;
    const today = localToday(now);
    const day = ((job.payload ?? {}) as Record<string, unknown>).day;
    // A reminder is for its own morning: one that only runs the next day is dropped.
    if (typeof day === "string" && day !== today.toISOString().slice(0, 10)) return;

    const data = forWorkspace({ workspaceId: job.workspaceId }, db);
    const people = (await data.members.people()).filter(eligible);
    if (people.length === 0) return;
    const ids = people.map((person) => person.id);
    const [stored, contacts] = await Promise.all([
      data.notificationPreferences.listFor(ids),
      data.members.contacts(ids),
    ]);
    const origin = appOrigin();
    const tomorrow = addDays(today, 1);
    const failures: unknown[] = [];

    for (const person of people) {
      try {
        const contact = contacts.find((one) => one.id === person.id);
        // Both steps of the opt-in: WhatsApp on, and the box ticked.
        if (!contact?.whatsapp) continue;
        const choices = resolveChoices(stored.filter((row) => row.membershipId === person.id));
        if (!choices.DUE_REMINDER.WHATSAPP) continue;
        const eve = choices.DUE_REMINDER_EVE.WHATSAPP;

        const found = await data.notifications.reminderTasks(
          person.id,
          eve ? [today, tomorrow] : [today],
        );
        const byId = new Map(found.map((task) => [task.id, task]));
        const candidates: ReminderCandidate[] = found.map((task) => ({
          id: task.id,
          number: task.number,
          dueDate: task.dueDate,
          ownerId: task.ownerId,
          closed: task.category === "DONE",
          parked: task.category === "PARKED",
          reportedDone: false,
        }));
        const picks = remindersFor(person.id, candidates, today, eve);
        if (picks.length === 0) continue;

        try {
          await data.transaction(async (tx) => {
            const whatsappIds: string[] = [];
            // In order, so that the rows (and the sends) follow task numbers.
            for (const { task: pick, stage } of picks) {
              const task = byId.get(pick.id)!;
              const message = reminderMessage({
                recipientName: contact.name,
                key: taskKey(task.number),
                title: task.title,
                client: task.clientName,
                due: task.dueDate,
                stage,
                taskUrl: new URL(`/tasks/${taskKey(task.number)}`, origin).toString(),
              });
              whatsappIds.push(
                await tx.outbox.whatsapp({
                  userId: contact.userId,
                  template: message.template,
                  params: message.params,
                  taskId: task.id,
                }),
              );
            }
            const claimed = await tx.outbox.job({
              kind: NOTIFY_REMINDER_SEND_JOB,
              dedupeKey: reminderSendKey(person.id, today),
              runAt: now,
              payload: { recipientId: person.id, whatsappIds: whatsappIds.join(",") },
            });
            if (!claimed) throw new AlreadyQueued();
          });
        } catch (error) {
          // Another run got there first; its messages are the reminders.
          if (!(error instanceof AlreadyQueued)) throw error;
        }
      } catch (error) {
        // One person must not stop the rest; the run is retried and is idempotent.
        failures.push(error);
      }
    }
    if (failures.length > 0) {
      throw new Error(
        `${failures.length} ${failures.length === 1 ? "person" : "people"} could not be sent reminders: ${
          failures[0] instanceof Error ? failures[0].message : "unknown error"
        }`,
      );
    }
  };
}

/** Delivers one person's queued reminders, in order. See the file comment. */
export function notifyReminderSendHandler(deps: ReminderSendDeps = {}): JobHandler {
  return async (job, { db }) => {
    const { recipientId, whatsappIds } = (job.payload ?? {}) as Record<string, unknown>;
    if (!job.workspaceId || typeof recipientId !== "string" || typeof whatsappIds !== "string") {
      return;
    }
    const ids = whatsappIds.split(",").filter((id) => id !== "");
    const data = forWorkspace({ workspaceId: job.workspaceId }, db);
    const person = (await data.members.people()).find((one) => one.id === recipientId);
    if (!eligible(person)) {
      for (const id of ids) await skipWhatsApp(id, SKIPPED_PERSON, { db });
      return;
    }
    const rows = await db.outboundWhatsApp.findMany({
      where: { id: { in: ids }, workspaceId: job.workspaceId },
      select: { id: true, taskId: true },
    });
    let failed = 0;
    for (const id of ids) {
      const taskId = rows.find((row) => row.id === id)?.taskId;
      // The task may have been finished while a failed message waited for a retry.
      const task = taskId ? await data.notifications.escalationTask(taskId) : null;
      if (!task || task.category === "DONE" || task.category === "PARKED") {
        await skipWhatsApp(id, SKIPPED_TASK, { db });
        continue;
      }
      const sent = await retryWhatsApp(id, { db, ...deps.whatsapp });
      if (sent?.status === "FAILED") failed += 1;
    }
    if (failed > 0) {
      throw new Error(
        `${failed} reminder ${failed === 1 ? "message" : "messages"} could not be delivered (attempt ${job.attempts} of ${MAX_ATTEMPTS}).`,
      );
    }
  };
}
