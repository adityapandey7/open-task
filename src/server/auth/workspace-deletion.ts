// Deleting a whole workspace (E11 S145, S146): asking for it, cancelling it, and
// the jobs that remind the Admins, delete it and send the emails. No Next.js imports.
import { DELETE_WORKSPACE_PATH } from "../../lib/workspace-deletion";
import { retryEmail, type EmailDependencies } from "../email";
import {
  cancelDeletion,
  countAccounts,
  deleteLeftovers,
  deleteWorkspaceRecords,
  filesLeft,
  findPlannedDeletion,
  identityDb,
  planDeletion,
  remindOfDeletion,
  setFilesLeft,
  type Actor,
  type CancelOutcome,
  type IdentityDb,
  type PlannedDeletion,
  type PlanOutcome,
} from "../identity";
import type { JobHandler } from "../jobs";
import { codedError, logFailure } from "../log";
import { can } from "../policy/permissions";
import { defaultStorage, type FileStorage } from "../storage";
import { appOrigin } from "./config";

export type { CancelOutcome, PlannedDeletion, PlanOutcome };

const page = () => new URL(DELETE_WORKSPACE_PATH, appOrigin()).toString();

/** Asks for the deletion of the actor's workspace, after the waiting time. */
export async function planWorkspaceDeletion(
  actor: Actor,
  typedName: unknown,
  client?: IdentityDb,
  now = new Date(),
): Promise<PlanOutcome> {
  if (!can(actor, "workspace.delete")) return { status: "forbidden" };
  return planDeletion(actor, typedName, { now, link: page() }, identityDb(client));
}

export async function cancelWorkspaceDeletion(
  actor: Actor,
  client?: IdentityDb,
  now = new Date(),
): Promise<CancelOutcome> {
  if (!can(actor, "workspace.delete")) return { status: "forbidden" };
  return cancelDeletion(actor, now, identityDb(client));
}

/** For the notice on every staff page. */
export const readPlannedDeletion = (actor: Actor, client?: IdentityDb) =>
  findPlannedDeletion(actor.workspaceId, identityDb(client));

/** For the page itself. */
export async function readWorkspaceDeletion(actor: Actor, client?: IdentityDb) {
  const [planned, accounts] = await Promise.all([
    readPlannedDeletion(actor, client),
    countAccounts(actor.workspaceId, identityDb(client)),
  ]);
  return { planned, ...accounts };
}

const text = (payload: unknown, field: string) => {
  const value = (payload as Record<string, unknown> | null)?.[field];
  return typeof value === "string" ? value : "";
};

/**
 * Whatever is next for one deletion: the reminder, or the deletion itself and then
 * its files. Safe to repeat; it fails while a file is left, so that it is tried again.
 */
export const createDeletionHandler =
  ({ storage = defaultStorage }: { storage?: () => FileStorage } = {}): JobHandler =>
  async (job, { now, db }) => {
    const workspaceId = text(job.payload, "workspaceId");
    if (await remindOfDeletion(workspaceId, { now, link: page() }, db)) return;
    await deleteWorkspaceRecords(workspaceId, now, db);
    await deleteLeftovers(workspaceId, db);

    const keys = await filesLeft(workspaceId, db);
    if (keys.length === 0) return;
    const files = storage();
    const stuck: string[] = [];
    for (const key of keys) {
      try {
        await files.delete(key);
      } catch (error) {
        logFailure("workspace-file-not-deleted", error);
        stuck.push(key);
      }
    }
    await setFilesLeft(workspaceId, stuck, db);
    if (stuck.length > 0) throw codedError("FILES_LEFT", `${stuck.length} files are left.`);
  };

/** Sends one of the emails above. Its row was saved together with the change. */
export const createDeletionMailHandler =
  ({ provider }: Pick<EmailDependencies, "provider"> = {}): JobHandler =>
  async (job, { db }) => {
    // Null: it went out, or the workspace is gone and the email with it.
    const sent = await retryEmail(text(job.payload, "emailId"), { db, provider });
    if (sent?.status === "FAILED") throw codedError("EMAIL_NOT_SENT", "The email did not go out.");
  };
