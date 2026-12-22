// The source of a task an email created (E10 S82): what the Source panel shows,
// the original message, and filing a task that needs triage under a client.
// Every function checks the actor itself; a client user gets nothing, as for any
// staff task. No Next.js imports.
import { moment } from "../../lib/dates";
import { extensionOf, FILE_TYPES, sizeLabel } from "../../lib/deliverable";
import { decodeSkipped, skipWords, type SkipReason } from "../../lib/email-task";
import { taskNumber } from "../../lib/task";
import {
  forWorkspace,
  type ClientRecord,
  type CreatedMessageRecord,
  type ScopedData,
} from "../data";
import type { Facts } from "../policy/permissions";
import { changesBetween, recordChanges } from "./activity";
import type { Db, WorkActor } from "./actor";
import { listClients } from "./clients";
import { findVisibleTask, holdVisibleTask, mayBeGiven, orNull } from "./tasks";

export interface SkippedFile {
  name: string;
  reason: SkipReason;
  /** "is a type of file that is not allowed" */
  words: string;
}

export interface SourceView {
  /** "10 Dec 2026, 14:42" */
  received: string;
  /** "Website build address (project)" or "Workspace address (Inbox)". */
  sentTo: string;
  /** Null for someone who may not read the original: the sender is hidden too. */
  from: string | null;
  subject: string | null;
  /** How many files the email carried, and those that were not added. */
  files: { count: number; skipped: SkippedFile[] };
  original: "available" | "removed" | "no-access";
  /** No client yet. */
  triage: boolean;
  /** Admin or the task owner, and the task still has no client. */
  canSetClient: boolean;
}

export type SourceRead =
  /** No such task for this actor. */
  | { status: "denied" }
  /** The task was not made from an email. */
  | { status: "none" }
  | { status: "ok"; source: SourceView };

/** Admin, the client's Manager or the task owner may read the original text. */
function mayReadOriginal(actor: WorkActor, facts: Facts): boolean {
  if (actor.role === "ADMIN") return true;
  if (facts.isTaskOwner) return true;
  return actor.role === "MANAGER" && facts.inAssignedClient === true;
}

/** Admin, or the owner of the task, may file it under a client. */
const mayFile = (actor: WorkActor, facts: Facts) =>
  actor.role === "ADMIN" || facts.isTaskOwner === true;

const skippedOf = (message: CreatedMessageRecord): SkippedFile[] =>
  message.skippedFiles.map((entry) => {
    const { reason, name } = decodeSkipped(entry);
    return { name, reason, words: skipWords(reason, null) };
  });

export async function getEmailSource(
  actor: WorkActor,
  key: unknown,
  db?: Db,
): Promise<SourceRead> {
  const data = forWorkspace(actor, db);
  const found = await findVisibleTask(actor, key, data);
  if (!found) return { status: "denied" };
  const { task, facts } = found;
  if (!task.fromEmail) return { status: "none" };
  const message = await data.inboundMessages.createdTask(task.id);
  if (!message) return { status: "none" };
  const reads = mayReadOriginal(actor, facts);
  const project = message.address?.projectName ?? null;
  return {
    status: "ok",
    source: {
      received: moment(message.receivedAt),
      sentTo: project ? `${project} address (project)` : "Workspace address (Inbox)",
      from: reads ? message.sender : null,
      subject: reads ? message.subject : null,
      files: { count: message.attachmentCount, skipped: skippedOf(message) },
      original: !reads ? "no-access" : message.body === null ? "removed" : "available",
      triage: task.client === null,
      canSetClient: task.client === null && mayFile(actor, facts),
    },
  };
}

// ---- The original message ----

export interface OriginalView {
  from: string;
  received: string;
  subject: string;
  text: string;
  files: {
    /** The id of the task's file this one became. */
    id: string;
    name: string;
    detail: string;
  }[];
  skipped: SkippedFile[];
}

export type OriginalRead =
  | { status: "denied" }
  /** Its text was removed. */
  | { status: "removed" }
  | { status: "ok"; original: OriginalView };

export async function getOriginal(
  actor: WorkActor,
  key: unknown,
  db?: Db,
): Promise<OriginalRead> {
  const data = forWorkspace(actor, db);
  const found = await findVisibleTask(actor, key, data);
  if (!found || !found.task.fromEmail || !mayReadOriginal(actor, found.facts)) {
    return { status: "denied" };
  }
  const message = await data.inboundMessages.createdTask(found.task.id);
  if (!message) return { status: "denied" };
  if (message.body === null) return { status: "removed" };
  // The files the email brought are the task's first ones, oldest first.
  const skipped = skippedOf(message);
  const added = Math.max(message.attachmentCount - skipped.length, 0);
  const versions = (await data.deliverables.versions(found.task.id))
    .filter((version) => version.kind === "FILE")
    .reverse()
    .slice(0, added);
  return {
    status: "ok",
    original: {
      from: message.sender ?? "",
      received: moment(message.receivedAt),
      subject: message.subject ?? "",
      text: message.body,
      files: versions.map((version) => {
        const name = version.fileName ?? "file";
        const extension = extensionOf(name);
        return {
          id: version.id,
          name,
          detail: `${extension ? FILE_TYPES[extension].label : "File"}, ${sizeLabel(version.size ?? 0)}`,
        };
      }),
      skipped,
    },
  };
}

// ---- Setting the client ----

export interface TriageForm {
  clients: {
    id: string;
    name: string;
    /** The client's first active Manager, who the task may be handed to. */
    manager: { id: string; name: string } | null;
  }[];
  /** The task's version, sent back with the choice. */
  version: number;
  /** The current owner's name, for the hand-over line. */
  owner: string;
}

export type TriageFormRead =
  | { status: "denied" }
  /** It has a client already. */
  | { status: "filed" }
  | ({ status: "ok" } & TriageForm);

const named = (person: { name: string | null; email: string }) =>
  person.name ?? person.email;

export async function getTriageForm(
  actor: WorkActor,
  key: unknown,
  db?: Db,
): Promise<TriageFormRead> {
  const data = forWorkspace(actor, db);
  const found = await findVisibleTask(actor, key, data);
  if (!found || !found.task.fromEmail || !mayFile(actor, found.facts)) {
    return { status: "denied" };
  }
  if (found.task.client !== null) return { status: "filed" };
  const clients = (await listClients(actor, db)) ?? [];
  return {
    status: "ok",
    version: found.task.version,
    owner: named(found.task.owner),
    clients: clients.map((client) => ({
      id: client.id,
      name: client.name,
      manager: client.managers[0] ?? null,
    })),
  };
}

export type SetClientOutcome =
  | { status: "denied" }
  /** Nothing was changed. */
  | { status: "invalid"; error: string }
  /** Someone filed it first, or it changed since the person looked. */
  | {
      status: "conflict";
      /** The client it has now; null if it was something else that changed. */
      client: string | null;
      /** Who set that client. */
      by?: string;
      /** "22 Dec 2026, 14:42" */
      at?: string;
    }
  | { status: "ok"; client: string; owner: string | null };

export const CHOOSE_A_CLIENT = "Choose a client to clear Needs triage.";
export const GONE_CLIENT = "You can no longer use this client. Choose another one.";

const firstManager = (client: ClientRecord) =>
  client.managers.find((m) => m.role === "MANAGER" && m.deactivatedAt === null);

/**
 * Files the task under a client, which clears Needs triage; with `handOver` it
 * is also given to that client's Manager (a normal owner change in History).
 * `version` is the one the person was looking at.
 */
export async function setTriageClient(
  actor: WorkActor,
  key: unknown,
  input: { clientId: unknown; version: unknown; handOver: unknown },
  db?: Db,
): Promise<SetClientOutcome> {
  const number = taskNumber(key);
  if (number === null) return { status: "denied" };
  if (typeof input.clientId !== "string" || input.clientId === "") {
    return { status: "invalid", error: CHOOSE_A_CLIENT };
  }
  if (typeof input.version !== "number" || !Number.isInteger(input.version)) {
    return { status: "denied" };
  }
  const { clientId, version } = { clientId: input.clientId, version: input.version };
  const handOver = input.handOver === true;
  // The same choice the person is offered; checked again by the writes below.
  const offered = ((await listClients(actor, db)) ?? []).some((c) => c.id === clientId);
  return forWorkspace(actor, db).transaction(
    async (tx): Promise<SetClientOutcome> => {
      const held = await holdVisibleTask(actor, number, tx);
      if (!held || !mayFile(actor, held.facts)) return { status: "denied" };
      const { task } = held;
      if ((await tx.inboundMessages.createdTask(task.id)) === null) {
        return { status: "denied" };
      }
      if (task.clientId !== null || task.version !== version) {
        return { status: "conflict", ...(await clientNow(tx, task)) };
      }
      const chosen = offered ? await orNull(tx.clients.get(clientId)) : null;
      if (!chosen) return { status: "invalid", error: GONE_CLIENT };
      const manager = handOver ? firstManager(chosen) : undefined;
      let ownerChange: { ownerId: string; assignedById: string } | undefined;
      let newOwner: string | null = null;
      if (manager && manager.membershipId !== task.ownerId) {
        if (!(await mayBeGiven(tx, manager.membershipId, chosen.id))) {
          return { status: "invalid", error: GONE_CLIENT };
        }
        ownerChange = { ownerId: manager.membershipId, assignedById: actor.membershipId };
        newOwner = named(manager);
      } else if (!(await ownerMayKeep(tx, task.ownerId, chosen.id))) {
        // A Manager of other clients cannot keep a task of this one.
        return { status: "invalid", error: GONE_CLIENT };
      }
      if (!(await tx.tasks.setClient(task.id, version, chosen.id, ownerChange))) {
        return { status: "conflict", client: null };
      }
      await recordChanges(
        tx,
        { actorId: actor.membershipId, source: "APP" },
        { entityType: "task", entityId: task.id },
        changesBetween(
          { client: null, owner: task.ownerId, assignedBy: task.assignedById },
          {
            client: chosen.name,
            owner: ownerChange?.ownerId ?? task.ownerId,
            assignedBy: ownerChange?.assignedById ?? task.assignedById,
          },
        ),
      );
      return { status: "ok", client: chosen.name, owner: newOwner };
    },
  );
}

/** The client the task has now, and who set it when. */
async function clientNow(tx: ScopedData, task: { id: string; clientId: string | null }) {
  const client = task.clientId ? await orNull(tx.clients.get(task.clientId)) : null;
  if (!client) return { client: null };
  const last = await tx.activity.latestOf("task", task.id, "client");
  const person = last && (await tx.members.people()).find((one) => one.id === last.actorId);
  return {
    client: client.name,
    ...(last && person ? { by: named(person), at: moment(last.createdAt) } : {}),
  };
}

/** The current owner may keep the task once it has a client. */
async function ownerMayKeep(tx: ScopedData, ownerId: string, clientId: string) {
  const owner = (await tx.members.people()).find((person) => person.id === ownerId);
  if (!owner) return false;
  // Only a Manager is bound to the client.
  if (owner.role !== "MANAGER") return true;
  return tx.clients.holdManager(clientId, owner.id);
}
