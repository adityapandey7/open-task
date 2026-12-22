// Client companies. Every function checks the actor itself, and takes only ids
// of this workspace's clients and memberships. No Next.js imports.
import { checkClientName, type ClientChanges } from "../../lib/client-work";
import {
  forWorkspace,
  NameTakenError,
  NotFoundError,
  type ClientRecord,
  type ScopedData,
} from "../data";
import { can, scopeFor } from "../policy/permissions";
import { clientScope } from "../portal/scope";
import { assignment, type Db, type WorkActor } from "./actor";
import type { Audience } from "./tasks";

export interface ClientSummary {
  id: string;
  name: string;
  createdAt: Date;
  /** Active Managers only, A to Z. */
  managers: { id: string; name: string }[];
}

export interface ManagerChoice {
  id: string;
  name: string;
  email: string;
}

const isManager = (member: { role: string; deactivatedAt: Date | null }) =>
  member.role === "MANAGER" && member.deactivatedAt === null;

const byName = (a: { name: string }, b: { name: string }) =>
  a.name.localeCompare(b.name);

const summary = ({
  id,
  name,
  createdAt,
  managers,
}: ClientRecord): ClientSummary => ({
  id,
  name,
  createdAt,
  managers: managers
    .filter(isManager)
    .map((m) => ({ id: m.membershipId, name: m.name ?? m.email }))
    .sort(byName),
});

/** Null for a role with no client access at all. */
export async function listClients(
  actor: WorkActor,
  db?: Db,
): Promise<ClientSummary[] | null> {
  const scope = scopeFor(actor.role, "client.view");
  if (scope === "none") return null;
  const { clients } = forWorkspace(actor, db);
  if (scope === "all") return (await clients.list()).map(summary);
  if (scope === "assignedClients") {
    return (await clients.listManagedBy(actor.membershipId)).map(summary);
  }
  if (scope === "own") {
    const rows = await clients.listWithTasksOwnedBy(actor.membershipId);
    return rows.map(summary);
  }
  // Client users have no staff list of clients: the portal names their company.
  return [];
}

/**
 * The client, if the actor may see it. Null alike for an unknown id, another
 * workspace's and one outside the actor's scope.
 */
export async function findVisibleClient(
  actor: WorkActor,
  id: unknown,
  data: Pick<ScopedData, "clients" | "tasks">,
  audience: Audience = "staff",
): Promise<ClientRecord | null> {
  const scope = scopeFor(actor.role, "client.view");
  if (scope === "none") return null;
  if ((audience === "client") !== (actor.role === "CLIENT")) return null;
  try {
    if (audience === "client") {
      const company = clientScope(actor);
      // Only their own company is ever fetched.
      if (!company || id !== company.clientId) return null;
      const client = await data.clients.get(company.clientId);
      const facts = {
        ownCompany: client.id === company.clientId,
        // A company is visible to its own users as such.
        sharedWithClient: true,
      };
      return can(actor, "client.view", facts) ? client : null;
    }
    const client = await data.clients.get(id as string);
    const managerIds = client.managers.map((m) => m.membershipId);
    const facts = {
      ...assignment(actor, managerIds),
      isTaskOwner:
        scope === "own" &&
        (await data.tasks.isOwner(actor.membershipId, { clientId: client.id })),
    };
    return can(actor, "client.view", facts) ? client : null;
  } catch (error) {
    if (error instanceof NotFoundError) return null;
    throw error;
  }
}

export async function getClient(
  actor: WorkActor,
  id: unknown,
  db?: Db,
): Promise<ClientSummary | null> {
  const client = await findVisibleClient(actor, id, forWorkspace(actor, db));
  return client && summary(client);
}

/** The active Managers who can be assigned; null for anyone but an Admin. */
export async function listManagerChoices(
  actor: WorkActor,
  db?: Db,
): Promise<ManagerChoice[] | null> {
  if (!can(actor, "client.manage")) return null;
  const people = await forWorkspace(actor, db).members.people();
  return people
    .filter(isManager)
    .map(({ id, name, email }) => ({ id, name: name ?? email, email }))
    .sort(byName);
}

export type SaveClientOutcome =
  | { status: "denied" }
  | { status: "gone" }
  | { status: "invalid"; field: "name" | "managers"; error: string }
  /** Someone else saved it first; nothing was stored. The client as it is now. */
  | { status: "changed"; client: ClientSummary; changes: ClientChanges }
  | { status: "ok"; client: ClientSummary };

const NOT_A_MANAGER = {
  status: "invalid",
  field: "managers",
  error: "Someone you chose is no longer an active Manager. Check the list.",
} as const;

const MAX_MANAGERS = 500;

function chosenIds(value: unknown): string[] {
  if (
    !Array.isArray(value) ||
    value.length > MAX_MANAGERS ||
    !value.every((id) => typeof id === "string")
  ) {
    throw new TypeError("Not a list of Managers.");
  }
  return [...new Set<string>(value)];
}

export interface ClientInput {
  name: unknown;
  managerIds: unknown;
}

export interface ClientEdit extends ClientInput {
  /**
   * The name and Managers the form started from, `{ name, managerIds }`: if the
   * client has changed since, nothing is stored (S105). Not compared if left out.
   */
  opened?: unknown;
}

function openedWith(value: unknown): { name: string; managerIds: string[] } | null {
  if (value === undefined) return null;
  const { name, managerIds } = (value ?? {}) as Record<string, unknown>;
  if (typeof name !== "string") throw new TypeError("Not a client.");
  return { name, managerIds: chosenIds(managerIds) };
}

/**
 * What differs between the client as the form had it and as it is stored; null
 * if nothing does. Only active Managers count: the form offers no one else, and
 * someone who has stopped being one has a message of their own.
 */
function changesSince(
  opened: { name: string; managerIds: string[] },
  stored: ClientSummary,
  eligible: Map<string, string>,
): ClientChanges | null {
  const now = stored.managers.map((manager) => manager.id);
  const people = (ids: string[]) =>
    ids.map((id) => ({ id, name: eligible.get(id)! })).sort(byName);
  const changes = {
    name: stored.name === opened.name ? null : stored.name,
    added: people(now.filter((id) => !opened.managerIds.includes(id))),
    removed: people(
      opened.managerIds.filter((id) => eligible.has(id) && !now.includes(id)),
    ),
  };
  return changes.name === null && changes.added.length + changes.removed.length === 0
    ? null
    : changes;
}

/** Creates (a null `id`) or updates, with the assignments, all or nothing. */
async function save(
  actor: WorkActor,
  id: string | null,
  input: ClientEdit,
  db?: Db,
): Promise<SaveClientOutcome> {
  if (!can(actor, "client.manage")) return { status: "denied" };
  const checked = checkClientName(input.name);
  if (checked.status === "malformed") throw new TypeError("Not a name.");
  if (checked.status === "invalid") {
    return { status: "invalid", field: "name", error: checked.error };
  }
  const chosen = chosenIds(input.managerIds);
  const opened = openedWith(input.opened);
  const data = forWorkspace(actor, db);

  try {
    return await data.transaction(async (tx): Promise<SaveClientOutcome> => {
      // Held first: of two saves at once, the second sees what the first did.
      const before = id === null ? null : await tx.clients.hold(id);
      const eligible = new Map(
        (await tx.members.people())
          .filter(isManager)
          .map((p) => [p.id, p.name ?? p.email]),
      );
      // Another workspace's id is simply not among them.
      if (!chosen.every((member) => eligible.has(member))) {
        return NOT_A_MANAGER;
      }
      if (before && opened) {
        const stored = summary(before);
        const same =
          stored.name === checked.name &&
          stored.managers.length === chosen.length &&
          stored.managers.every((manager) => chosen.includes(manager.id));
        const changes = same ? null : changesSince(opened, stored, eligible);
        if (changes) return { status: "changed", client: stored, changes };
      }
      const saved = before
        ? await tx.clients.rename(before.id, checked.name)
        : await tx.clients.create(checked.name);
      // Only active Managers are offered, so only they can be unticked.
      const removed = (before?.managers ?? [])
        .map((m) => m.membershipId)
        .filter((m) => eligible.has(m) && !chosen.includes(m));
      await tx.clients.removeManagers(saved.id, removed);
      await tx.clients.addManagers(saved.id, chosen);
      return { status: "ok", client: summary(await tx.clients.get(saved.id)) };
    });
  } catch (error) {
    if (error instanceof NotFoundError) return { status: "gone" };
    if (!(error instanceof NameTakenError)) throw error;
    // Read outside the failed transaction, for the name as it was saved.
    const taken = await data.clients.findByName(checked.name);
    return {
      status: "invalid",
      field: "name",
      error: `You already have a client called ${taken?.name ?? checked.name}.`,
    };
  }
}

export const createClient = (actor: WorkActor, input: ClientInput, db?: Db) =>
  save(actor, null, input, db);

export const updateClient = (
  actor: WorkActor,
  id: unknown,
  input: ClientEdit,
  db?: Db,
) =>
  // Anything but a string names no client, and must not mean "create".
  save(actor, typeof id === "string" ? id : "", input, db);
