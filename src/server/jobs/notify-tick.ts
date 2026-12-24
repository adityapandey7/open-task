// The notification tick (E07 S124): a job per workspace that runs every minute
// and schedules the work that is due, so that digests and escalations need no
// scheduler of their own beyond the existing one.
//
// `notify.tick` re-enqueues itself for the next minute under a key made of the
// workspace and the minute, so a repeat or a second runner finds the job already
// there and creates nothing extra. Whatever else is due (the daily digest of
// each person and the day's escalation check, from 08:00 workspace time) is
// scheduled under deterministic keys too, so a tick may run any number of times
// for the same minute. The route that the every-minute scheduler calls seeds
// the first tick of each workspace and starts a chain again if it ever broke
// (`seedNotifyTicks`). It lives with the job runner because it uses the
// unscoped database client, like the runner. No Next.js imports.
import {
  dailyWorkDue,
  digestJobKey,
  escalationJobKey,
  minuteStart,
  nextTickAt,
  NOTIFY_DIGEST_JOB,
  NOTIFY_ESCALATION_JOB,
  NOTIFY_TICK_JOB,
  tickKey,
  TICK_KEEP_MS,
} from "../../lib/notification";
import { INBOUND_PRUNE_JOB } from "../../lib/inbound";
import { NOTIFY_REMINDER_JOB, reminderJobKey } from "../../lib/reminder-message";
import { RECURRENCE_JOB, recurrenceJobKey } from "../../lib/recurrence";
import type { PrismaClient } from "../../generated/prisma/client";
import { forWorkspace } from "../data";
import { defaultDbClient } from "../db";
import { enqueueJobs, type EnqueueJob, type JobHandler } from "./index";

const dayText = (day: Date) => day.toISOString().slice(0, 10);

/**
 * The tick of one workspace. Never sends anything itself: it only makes sure
 * the next tick and the work that is due exist.
 */
export const notifyTickHandler: JobHandler = async (job, { now, db }) => {
  // A job without a workspace can never succeed: finish it rather than retry it.
  const workspaceId = job.workspaceId;
  if (!workspaceId) return;
  // A deleted workspace (E11 S145): the chain ends here.
  if ((await db.workspace.count({ where: { id: workspaceId } })) === 0) return;

  const next = nextTickAt(now);
  const due: EnqueueJob[] = [
    {
      kind: NOTIFY_TICK_JOB,
      dedupeKey: tickKey(workspaceId, next),
      runAt: next,
      workspaceId,
    },
  ];

  const daily = dailyWorkDue(now);
  if (daily) {
    const day = dayText(daily.day);
    const people = await forWorkspace({ workspaceId }, db).members.people();
    for (const person of people) {
      // Clients get no digest, and the deactivated are not told anything.
      if (person.role === "CLIENT" || person.deactivatedAt !== null) continue;
      due.push({
        kind: NOTIFY_DIGEST_JOB,
        dedupeKey: digestJobKey(workspaceId, person.id, daily.day),
        runAt: daily.runAt,
        payload: { membershipId: person.id, day },
        workspaceId,
      });
    }
    // The day's recurring tasks (E08 S65), once per workspace and local day.
    due.push({
      kind: RECURRENCE_JOB,
      dedupeKey: recurrenceJobKey(workspaceId, daily.day),
      runAt: daily.runAt,
      workspaceId,
    });
    // Old unmatched and rejected mail metadata (E10 S81), once per day.
    due.push({
      kind: INBOUND_PRUNE_JOB,
      dedupeKey: `inbound-prune:${workspaceId}:${day}`,
      runAt: daily.runAt,
      workspaceId,
    });
    // The WhatsApp due-date reminders (E10 S87), once per workspace and local day.
    due.push({
      kind: NOTIFY_REMINDER_JOB,
      dedupeKey: reminderJobKey(workspaceId, daily.day),
      runAt: daily.runAt,
      payload: { day },
      workspaceId,
    });
    due.push({
      kind: NOTIFY_ESCALATION_JOB,
      dedupeKey: escalationJobKey(workspaceId, daily.day),
      runAt: daily.runAt,
      payload: { day },
      workspaceId,
    });
  }
  await enqueueJobs(due, db);

  // Finished ticks are only history; keep a day of them.
  await db.scheduledJob.deleteMany({
    where: {
      workspaceId,
      kind: NOTIFY_TICK_JOB,
      status: "DONE",
      runAt: { lt: new Date(now.getTime() - TICK_KEEP_MS) },
    },
  });
};

/**
 * Makes sure every workspace has its tick for this minute: starts the chain the
 * first time, and again if a tick ever ran out of attempts. Idempotent, so the
 * scheduler may call it as often as it likes.
 */
export async function seedNotifyTicks(
  now: Date,
  db: PrismaClient = defaultDbClient(),
): Promise<number> {
  const workspaces = await db.workspace.findMany({ select: { id: true } });
  const minute = minuteStart(now);
  return enqueueJobs(
    workspaces.map(({ id }) => ({
      kind: NOTIFY_TICK_JOB,
      dedupeKey: tickKey(id, minute),
      runAt: minute,
      workspaceId: id,
    })),
    db,
  );
}
