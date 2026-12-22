// The template picker's reads and the Workspace mode notice (E09 S71). Applying
// is `applyTemplate` (S70). Reading the picker and applying need template.apply
// (Admin only); a person who may not still learns who can, never anything else.
// A client user has no role here at all. No Next.js imports.
import { localWeekdayDay } from "../../lib/dates";
import { type TemplateDefinition } from "../../lib/templates";
import { noticeWords } from "../../lib/templates/setup";
import { advancedModeOn } from "../../lib/workspace-mode";
import { forWorkspace } from "../data";
import { can } from "../policy/permissions";
import { offeredTemplates } from "../template-registry";
import type { Db, WorkActor } from "./actor";
import { workspaceStatuses } from "./statuses";

export type TemplatePicker =
  /** Not an Admin; `adminName` is one active Admin to ask, if there is one. */
  | { status: "denied"; adminName: string | null }
  | {
      status: "ok";
      templates: readonly TemplateDefinition[];
      /** The names the workspace has now, for the preview's totals. */
      existing: {
        statuses: string[];
        /** Active custom fields, against the cap of 20. */
        fields: number;
      };
      /** At least one client exists: the setup is not empty (mockup 8). */
      hasData: boolean;
      /** Already in Advanced mode, so applying turns nothing on. */
      advanced: boolean;
    };

const named = (person: { name: string | null; email: string }) =>
  person.name?.trim() || person.email;

/** Null for a client user, who has no such page. */
export async function getTemplatePicker(
  actor: WorkActor,
  db?: Db,
  registry?: readonly TemplateDefinition[],
): Promise<TemplatePicker | null> {
  if (actor.role === "CLIENT") return null;
  const data = forWorkspace(actor, db);
  if (!can(actor, "template.apply")) {
    const admin = (await data.members.people()).find(
      (person) => person.role === "ADMIN" && person.deactivatedAt === null,
    );
    return { status: "denied", adminName: admin ? named(admin) : null };
  }
  const [templates, statuses, clients, fields, workspace] = await Promise.all([
    registry ?? offeredTemplates(),
    workspaceStatuses(data),
    data.clients.list(),
    data.customFields.list(),
    data.workspace.get(),
  ]);
  return {
    status: "ok",
    templates,
    existing: {
      statuses: statuses.map((s) => s.name),
      fields: fields.filter((field) => field.archivedAt === null).length,
    },
    hasData: clients.length > 0,
    advanced: advancedModeOn(workspace),
  };
}

/**
 * Whether My Work, empty, points an Admin at Templates (mockup 13): a person
 * who may apply, in a workspace with no client, when a template is offered.
 */
export async function showsTemplateHint(
  actor: WorkActor,
  db?: Db,
  registry?: readonly TemplateDefinition[],
): Promise<boolean> {
  if (!can(actor, "template.apply")) return false;
  if ((registry ?? (await offeredTemplates())).length === 0) return false;
  return (await forWorkspace(actor, db).clients.list()).length === 0;
}

export interface ModeNotice {
  id: string;
  heading: string;
  text: string;
}

/**
 * The notice at the top of Workspace mode: the viewer's own newest undismissed
 * one, and only while Advanced is on (its link goes to a page that needs it).
 * Null for anyone who is not an Admin.
 */
export async function getModeNotice(
  actor: WorkActor,
  workspaceName: string,
  db?: Db,
): Promise<ModeNotice | null> {
  if (!can(actor, "template.apply")) return null;
  const data = forWorkspace(actor, db);
  const [workspace, notice] = await Promise.all([
    data.workspace.get(),
    data.modeNotices.latestFor(actor.membershipId),
  ]);
  if (!notice || !advancedModeOn(workspace)) return null;
  const words = noticeWords(
    notice.templateName,
    notice.fieldCount,
    workspaceName,
    localWeekdayDay(notice.createdAt),
  );
  return { id: notice.id, ...words };
}

export type DismissOutcome =
  | { status: "denied" }
  /** Not the viewer's notice, or none with this id. */
  | { status: "gone" }
  | { status: "ok" };

/** Dismisses the viewer's own notice; nobody else's is touched. */
export async function dismissModeNotice(
  actor: WorkActor,
  id: unknown,
  now: Date,
  db?: Db,
): Promise<DismissOutcome> {
  if (!can(actor, "template.apply")) return { status: "denied" };
  if (typeof id !== "string") return { status: "gone" };
  try {
    const found = await forWorkspace(actor, db).modeNotices.dismiss(
      id,
      actor.membershipId,
      now,
    );
    return found ? { status: "ok" } : { status: "gone" };
  } catch {
    // An id that cannot name anything is no notice of theirs.
    return { status: "gone" };
  }
}
