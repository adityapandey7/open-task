// Projects under a client company. Every function checks the actor itself.
// No Next.js imports.
import { checkProjectName } from "../../lib/client-work";
import {
  forWorkspace,
  NameTakenError,
  NotFoundError,
  type ProjectRecord,
} from "../data";
import { can, scopeFor } from "../policy/permissions";
import { assignment, type Db, type WorkActor } from "./actor";
import { findVisibleClient } from "./clients";

export interface ProjectSummary {
  id: string;
  name: string;
  createdAt: Date;
  client: { id: string; name: string };
}

const summary = ({ client, ...project }: ProjectRecord): ProjectSummary => ({
  ...project,
  client: { id: client.id, name: client.name },
});

/** Null for a role with no project access at all. */
export async function listProjects(
  actor: WorkActor,
  db?: Db,
): Promise<ProjectSummary[] | null> {
  const scope = scopeFor(actor.role, "project.view");
  if (scope === "none") return null;
  const { projects } = forWorkspace(actor, db);
  if (scope === "all") return (await projects.list()).map(summary);
  if (scope === "assignedClients") {
    return (await projects.listManagedBy(actor.membershipId)).map(summary);
  }
  if (scope === "own") {
    const rows = await projects.listWithTasksOwnedBy(actor.membershipId);
    return rows.map(summary);
  }
  // As for clients: client users read their projects through the portal.
  return [];
}

/**
 * The project, if the actor may see it. Null alike for an unknown id, another
 * workspace's and one outside the actor's scope.
 */
export async function getProject(
  actor: WorkActor,
  id: unknown,
  db?: Db,
): Promise<(ProjectSummary & { canOpenClient: boolean }) | null> {
  const scope = scopeFor(actor.role, "project.view");
  if (scope === "none") return null;
  try {
    const data = forWorkspace(actor, db);
    const project = await data.projects.get(id as string);
    const facts = {
      ...assignment(actor, project.client.managerIds),
      // Owning a task in the project also means owning one for its client.
      isTaskOwner:
        scope === "own" &&
        (await data.tasks.isOwner(actor.membershipId, {
          projectId: project.id,
        })),
    };
    if (!can(actor, "project.view", facts)) return null;
    return {
      ...summary(project),
      canOpenClient: can(actor, "client.view", facts),
    };
  } catch (error) {
    if (error instanceof NotFoundError) return null;
    throw error;
  }
}

/** One client's projects; null if the actor may not see that client. */
export async function listClientProjects(
  actor: WorkActor,
  clientId: unknown,
  db?: Db,
): Promise<ProjectSummary[] | null> {
  const data = forWorkspace(actor, db);
  const client = await findVisibleClient(actor, clientId, data);
  if (!client) return null;
  const rows = await data.projects.listForClient(client.id);
  const owned = new Set(
    scopeFor(actor.role, "project.view") === "own"
      ? (await data.projects.listWithTasksOwnedBy(actor.membershipId)).map(
          (project) => project.id,
        )
      : [],
  );
  return rows
    .filter(({ id, client: { managerIds } }) =>
      can(actor, "project.view", {
        ...assignment(actor, managerIds),
        isTaskOwner: owned.has(id),
      }),
    )
    .map(summary);
}

/** Whether to offer "Add project" on a client the actor can see. */
export const mayAddProject = (
  actor: WorkActor,
  client: { managers: { id: string }[] },
) =>
  can(
    actor,
    "project.manage",
    assignment(
      actor,
      client.managers.map((m) => m.id),
    ),
  );

export type AddProjectOutcome =
  /** Also for an unknown client, so that nothing is revealed. */
  | { status: "denied" }
  | { status: "invalid"; error: string }
  | { status: "ok"; name: string; clientName: string };

export async function addProject(
  actor: WorkActor,
  clientId: unknown,
  typed: unknown,
  db?: Db,
): Promise<AddProjectOutcome> {
  const denied = { status: "denied" } as const;
  if (scopeFor(actor.role, "project.manage") === "none") return denied;
  const data = forWorkspace(actor, db);
  const client = await findVisibleClient(actor, clientId, data);
  if (!client) return denied;
  const managerIds = client.managers.map((m) => m.membershipId);
  if (!can(actor, "project.manage", assignment(actor, managerIds))) {
    return denied;
  }
  const checked = checkProjectName(typed);
  if (checked.status === "malformed") throw new TypeError("Not a name.");
  if (checked.status === "invalid") {
    return { status: "invalid", error: checked.error };
  }
  try {
    const { name } = await data.projects.create(client.id, checked.name);
    return { status: "ok", name, clientName: client.name };
  } catch (error) {
    if (!(error instanceof NameTakenError)) throw error;
    const taken = await data.projects.findByName(client.id, checked.name);
    return {
      status: "invalid",
      error: `${client.name} already has a project called ${taken?.name ?? checked.name}.`,
    };
  }
}
