// The parts of a personal data request (E11 S93) that reach a person's account:
// the preview of an erasure, the erasure itself, and the records of an access
// copy. The workspace side (the list, the pages' views, starting a request, the
// download) is in src/server/work/data-requests.ts; this file joins it to the
// identity store, which is the only place that may touch users and sessions.
// Every function checks the actor itself; no Next.js imports.
import { emailMatches, type Eraser } from "../../lib/data-requests";
import { forWorkspace } from "../data";
import {
  eraseInvited,
  eraseMember,
  gatherAccessTables,
  identityDb,
  previewErasure,
  subjectEmail,
  ErasureStepError,
  type ErasureHooks,
  type ErasurePreviewCounts,
  type IdentityDb,
} from "../identity";
import { logFailure } from "../log";
import { can } from "../policy/permissions";
import {
  createAccessHandler,
  failRequest,
  registeredErasers,
  reopenRequest,
  startErasureRequest,
} from "../work/data-requests";
import type { WorkActor } from "../work/actor";

type Chosen = { kind: "member" | "invited"; id: string };

const mayErase = (actor: WorkActor) => can(actor, "dataRequest.erase");

// ---- The access copy's records ----

/** The `dataRequest.access` job, with the records of the person read from the identity store. */
export const dataRequestAccessHandler = createAccessHandler({
  gather: (workspaceId, subject, db) => gatherAccessTables(workspaceId, subject, identityDb(db)),
});

// ---- The check on the start screen ----

export type PreviewRead =
  | { status: "denied" }
  | { status: "not-found" }
  | { status: "self" }
  | { status: "last-admin" }
  | { status: "ok"; counts: ErasurePreviewCounts };

/** What an erasure of this person would change, or why it would be refused. Writes nothing. */
export async function previewErasureOf(
  actor: WorkActor,
  chosen: Chosen,
  db?: IdentityDb,
): Promise<PreviewRead> {
  if (!mayErase(actor)) return { status: "denied" };
  if (chosen.kind === "invited") {
    const found = await forWorkspace(actor, identityDb(db)).dataRequests.subject("invited", chosen.id);
    return found
      ? {
          status: "ok",
          counts: { comments: 0, descriptions: 0, notifications: 0, sessions: 0, tasks: 0, history: 0 },
        }
      : { status: "not-found" };
  }
  const read = await previewErasure(actor, chosen.id, identityDb(db));
  return read.status === "forbidden" ? { status: "denied" } : read;
}

// ---- The erasure ----

export type EraseResult =
  | { status: "denied" }
  | { status: "not-found" }
  | { status: "already" }
  | { status: "self" }
  | { status: "last-admin" }
  | { status: "busy" }
  /** What was typed is not the person's email. Nothing was created. */
  | { status: "email-mismatch" }
  /** A step failed and everything was rolled back. The request stays, as FAILED. */
  | { status: "failed"; id: string }
  | { status: "ok"; id: string };

export interface EraseOptions {
  now?: Date;
  erasers?: readonly Eraser[];
  hooks?: ErasureHooks;
}

/** The email that must be typed to confirm: the person's, as it is now. Null if they are not here. */
async function confirmationEmail(actor: WorkActor, chosen: Chosen, db: IdentityDb) {
  if (chosen.kind === "member") return subjectEmail(actor.workspaceId, chosen.id, db);
  return (await forWorkspace(actor, db).dataRequests.subject("invited", chosen.id))?.email ?? null;
}

/**
 * Starts an erasure and carries it out: the typed email is checked first (a
 * wrong one creates nothing), then the request is added and the erasure runs in
 * one transaction. If it fails, nothing was changed and the request is FAILED.
 */
export async function eraseSubject(
  actor: WorkActor,
  chosen: Chosen,
  typedEmail: unknown,
  db?: IdentityDb,
  options: EraseOptions = {},
): Promise<EraseResult> {
  if (!mayErase(actor)) return { status: "denied" };
  const client = identityDb(db);
  const email = await confirmationEmail(actor, chosen, client);
  if (email === null) return { status: "not-found" };
  if (!emailMatches(typedEmail, email)) return { status: "email-mismatch" };
  const begun = await startErasureRequest(actor, chosen, client);
  if (begun.status !== "ok") return begun;
  return run(actor, chosen, begun.id, client, options);
}

/** Try again for an erasure that stopped. The typed email is asked for again. */
export async function retryErasure(
  actor: WorkActor,
  requestId: unknown,
  typedEmail: unknown,
  db?: IdentityDb,
  options: EraseOptions = {},
): Promise<EraseResult> {
  if (!mayErase(actor)) return { status: "denied" };
  const client = identityDb(db);
  if (typeof requestId !== "string" || requestId === "") return { status: "not-found" };
  const record = await forWorkspace(actor, client).dataRequests.get(requestId);
  if (!record || record.kind !== "ERASURE") return { status: "not-found" };
  if (record.status === "DONE") return { status: "already" };
  const chosen: Chosen = record.subjectMembershipId
    ? { kind: "member", id: record.subjectMembershipId }
    : { kind: "invited", id: record.subjectInvitationId ?? "" };
  const email = await confirmationEmail(actor, chosen, client);
  if (email === null) return { status: "not-found" };
  if (!emailMatches(typedEmail, email)) return { status: "email-mismatch" };
  const reopened = await reopenRequest(actor, requestId, client, options.now);
  if (reopened.status === "denied") return { status: "denied" };
  if (reopened.status !== "ok") return { status: "not-found" };
  return run(actor, chosen, requestId, client, options);
}

async function run(
  actor: WorkActor,
  chosen: Chosen,
  requestId: string,
  db: IdentityDb,
  { now = new Date(), erasers = registeredErasers(), hooks }: EraseOptions,
): Promise<EraseResult> {
  const input = {
    asker: { workspaceId: actor.workspaceId, membershipId: actor.membershipId },
    requestId,
    now,
    erasers,
    hooks,
  };
  try {
    const outcome =
      chosen.kind === "member"
        ? await eraseMember({ ...input, membershipId: chosen.id }, db)
        : await eraseInvited({ ...input, invitationId: chosen.id }, db);
    if (outcome.status === "done") return { status: "ok", id: requestId };
    if (outcome.status === "already") return { status: "already" };
    // Refused inside the transaction (a race since the checks above): nothing changed.
    await failRequest(actor, requestId, "other", db, now);
    return outcome.status === "forbidden" ? { status: "denied" } : outcome;
  } catch (error) {
    logFailure("data-request-erasure-failed", error);
    const step = error instanceof ErasureStepError ? error.step : "other";
    await failRequest(actor, requestId, step, db, now);
    return { status: "failed", id: requestId };
  }
}
