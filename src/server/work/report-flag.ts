// The "Reported done" flag of a task, as the places that raise and take it down
// need it (E10 S85, S86). No Next.js imports. Everything here runs inside the
// caller's transaction, after the caller's own writes and with the task held, so
// a rolled-back action raises, clears and tells nobody.
import {
  confirmers,
  DECISION_FIELD,
  decisionValues,
  type ReportDecision,
} from "../../lib/report-confirm";
import type { ScopedData } from "../data";
import { notifyReportArrived, notifyReportDecided } from "../notify/events";
import { recordChanges } from "./activity";

/**
 * Tells the confirmers that a report was raised: every active Admin and the
 * Manager of the task's client, never the reporter. Called by the reply that
 * raised the flag (S85).
 */
export async function announceReport(
  tx: ScopedData,
  task: { id: string; number: number },
  reporterId: string,
  reportedAt: Date,
  via: "EMAIL" | "WHATSAPP" = "EMAIL",
): Promise<void> {
  const record = await tx.tasks.findByNumber(task.number);
  if (!record) return;
  const people = await tx.members.people();
  const ids = confirmers(people, record.client?.managerIds ?? [], reporterId).map(
    (person) => person.id,
  );
  await notifyReportArrived(tx, {
    taskId: task.id,
    reporterId,
    confirmerIds: ids,
    reportedAt,
    via,
  });
}

export interface Settled {
  reporterId: string;
  reportedAt: Date;
}

/**
 * Takes the flag down because a person decided it (confirmed, dismissed) or
 * because the task was completed some other way (cleared), and writes the
 * History entry that says which. The entry points at the emailed report, so
 * "View reply" works from it. Confirming and dismissing also tell the reporter.
 * Null if no flag was up (nothing is written), so two people cannot both win.
 */
export async function settleReport(
  tx: ScopedData,
  actorId: string,
  taskId: string,
  decision: ReportDecision,
  note: string | null = null,
): Promise<Settled | null> {
  const flag = await tx.tasks.report(taskId);
  if (!flag) return null;
  if (!(await tx.tasks.clearReport(taskId, flag.at))) return null;
  const raised = await tx.activity.latestOf("task", taskId, "reportedDone");
  await recordChanges(
    tx,
    {
      actorId,
      source: "APP",
      ...(raised?.sourceMessageId ? { sourceMessageId: raised.sourceMessageId } : {}),
    },
    { entityType: "task", entityId: taskId },
    [
      {
        field: DECISION_FIELD,
        ...decisionValues({
          decision,
          reporterId: flag.byId,
          reportedAt: flag.at,
          note,
        }),
      },
    ],
  );
  if (decision !== "cleared") {
    await notifyReportDecided(tx, {
      taskId,
      reporterId: flag.byId,
      deciderId: actorId,
      reportedAt: flag.at,
    });
  }
  return { reporterId: flag.byId, reportedAt: flag.at };
}
