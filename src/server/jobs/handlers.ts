// The job handlers the app runs. Feature stories add theirs here (S46: the
// approval reminder; S124: the notification tick and its digest and escalation
// jobs). The e2e handlers exist only under the test-clock flag.
import { APPROVAL_REMINDER_JOB } from "../../lib/approval-message";
import {
  NOTIFY_DELIVER_JOB,
  NOTIFY_DIGEST_JOB,
  NOTIFY_DIGEST_SEND_JOB,
  NOTIFY_ESCALATION_JOB,
  NOTIFY_TICK_JOB,
} from "../../lib/notification";
import { IMPORT_RUN_JOB } from "../../lib/import-run";
import { INBOUND_PRUNE_JOB } from "../../lib/inbound";
import { inboundPruneHandler } from "../inbound/prune";
import { RECURRENCE_JOB } from "../../lib/recurrence";
import { EXPORT_EXPIRE_JOB, EXPORT_WORKSPACE_JOB } from "../../lib/workspace-export";
import { DATA_ACCESS_JOB, DATA_EXPIRE_JOB } from "../../lib/data-requests";
import { dataRequestAccessHandler } from "../auth/data-requests";
import { dataRequestExpireHandler } from "../work/data-requests";
import { importRunHandler } from "../work/import-run";
import { workspaceExpireHandler, workspaceExportHandler } from "../work/workspace-export";
import { recurrenceGenerateHandler } from "../work/recurrence";
import { STORAGE_SWEEP_JOB } from "../../lib/storage-sweep";
import { storageSweepHandler } from "./storage-sweep";
import { notifyDeliverHandler } from "../notify/deliver";
import { notifyDigestHandler, notifyDigestSendHandler } from "../notify/digest";
import { notifyEscalationHandler } from "../notify/escalation";
import { NOTIFY_REMINDER_JOB, NOTIFY_REMINDER_SEND_JOB } from "../../lib/reminder-message";
import { notifyReminderHandler, notifyReminderSendHandler } from "../notify/reminder";
import { AUTH_PRUNE_JOB } from "../../lib/auth-prune";
import { authPruneHandler } from "../auth/prune";
import { DELETE_WORKSPACE_JOB, DELETION_MAIL_JOB } from "../../lib/workspace-deletion";
import { createDeletionHandler, createDeletionMailHandler } from "../auth/workspace-deletion";
import { notifyTickHandler } from "./notify-tick";
import {
  approvalReminderHandler,
  type ReminderDeps,
} from "../work/approval-reminder";
import type { JobHandler, JobHandlers } from "./index";
import { testClockEnabled } from "./test-clock";

/**
 * Counts its runs in AppMeta under a key from the job. Re-running a DONE job or
 * a retry that succeeded must leave the count at 1: this is the "marker" a real
 * handler writes with its side effect.
 */
const e2eRecord: JobHandler = async (job, { db }) => {
  const key = `e2e-job:${job.dedupeKey}`;
  const existing = await db.appMeta.findUnique({ where: { key } });
  if (existing) return;
  await db.appMeta.create({ data: { key, value: "1" } });
};

/** Fails until its `failTimes`-th attempt has passed, then records like above. */
const e2eFlaky: JobHandler = async (job, context) => {
  const { failTimes } = (job.payload ?? {}) as { failTimes?: number };
  if (job.attempts <= (failTimes ?? 0)) {
    throw new Error(`Planned failure on attempt ${job.attempts}.`);
  }
  await e2eRecord(job, context);
};

/** `delivery` is for tests: the fake providers. Without it, the configured ones. */
export function jobHandlers(
  env: Record<string, string | undefined> = process.env,
  delivery: ReminderDeps = {},
): JobHandlers {
  const handlers: JobHandlers = {
    [APPROVAL_REMINDER_JOB]: approvalReminderHandler(delivery),
    [NOTIFY_DELIVER_JOB]: notifyDeliverHandler(delivery),
    [NOTIFY_TICK_JOB]: notifyTickHandler,
    [NOTIFY_DIGEST_JOB]: notifyDigestHandler(),
    [NOTIFY_DIGEST_SEND_JOB]: notifyDigestSendHandler(delivery),
    [NOTIFY_ESCALATION_JOB]: notifyEscalationHandler(),
    [NOTIFY_REMINDER_JOB]: notifyReminderHandler(),
    [NOTIFY_REMINDER_SEND_JOB]: notifyReminderSendHandler(delivery),
    [RECURRENCE_JOB]: recurrenceGenerateHandler,
    [IMPORT_RUN_JOB]: importRunHandler,
    [INBOUND_PRUNE_JOB]: inboundPruneHandler,
    [AUTH_PRUNE_JOB]: authPruneHandler,
    [EXPORT_WORKSPACE_JOB]: workspaceExportHandler,
    [EXPORT_EXPIRE_JOB]: workspaceExpireHandler,
    [DATA_ACCESS_JOB]: dataRequestAccessHandler,
    [DATA_EXPIRE_JOB]: dataRequestExpireHandler,
    [STORAGE_SWEEP_JOB]: storageSweepHandler,
    [DELETE_WORKSPACE_JOB]: createDeletionHandler(),
    [DELETION_MAIL_JOB]: createDeletionMailHandler(),
  };
  if (testClockEnabled(env)) {
    handlers["e2e.record"] = e2eRecord;
    handlers["e2e.flaky"] = e2eFlaky;
  }
  return handlers;
}
