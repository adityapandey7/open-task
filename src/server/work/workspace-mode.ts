// Simple and Advanced mode (E08 S67). Changing it needs settings.manage (Admin),
// checked here on every write and again, against the database, inside the
// transaction: a role removed while the page was open is refused. No Next.js
// imports.
import { viewsUsing } from "../../lib/custom-values";
import {
  advancedModeOn,
  NO_DATA,
  type KeptData,
} from "../../lib/workspace-mode";
import { forWorkspace } from "../data";
import { can } from "../policy/permissions";
import type { Db, WorkActor } from "./actor";

export interface WorkspaceModeView {
  advanced: boolean;
  /** What switching back to Simple hides and keeps (counts). */
  kept: KeptData;
}

/** Null for anyone who may not manage settings. */
export async function getWorkspaceMode(
  actor: WorkActor,
  db?: Db,
): Promise<WorkspaceModeView | null> {
  if (!can(actor, "settings.manage")) return null;
  const data = forWorkspace(actor, db);
  const [workspace, fields, usage, queries] = await Promise.all([
    data.workspace.get(),
    data.customFields.list(),
    data.customValues.usage(),
    data.savedViews.customFilterQueries(),
  ]);
  return {
    advanced: advancedModeOn(workspace),
    kept: {
      ...NO_DATA,
      fields: fields.length,
      values: usage.values,
      tasks: usage.tasks,
      views: viewsUsing(queries).views,
    },
  };
}

/**
 * Whether custom field screens may show, for any staff role: this is the one
 * question S68 and S69 ask. A client user never sees custom fields, so the
 * answer is false without reading anything.
 */
export async function readAdvancedMode(
  actor: WorkActor,
  db?: Db,
): Promise<boolean> {
  if (actor.role === "CLIENT") return false;
  return advancedModeOn(await forWorkspace(actor, db).workspace.get());
}

export type SetModeOutcome =
  | { status: "denied" }
  | { status: "ok"; advanced: boolean; changed: boolean };

export async function setWorkspaceMode(
  actor: WorkActor,
  advanced: unknown,
  db?: Db,
): Promise<SetModeOutcome> {
  if (!can(actor, "settings.manage")) return { status: "denied" };
  if (typeof advanced !== "boolean") throw new TypeError("Not a mode.");
  return forWorkspace(actor, db).transaction(
    async (tx): Promise<SetModeOutcome> => {
      const asking = await tx.members.hold(actor.membershipId);
      if (asking?.deactivatedAt !== null || asking.role !== actor.role) {
        return { status: "denied" };
      }
      const now = advancedModeOn(await tx.workspace.get());
      if (now === advanced) return { status: "ok", advanced, changed: false };
      await tx.workspace.update({ advancedMode: advanced });
      return { status: "ok", advanced, changed: true };
    },
  );
}
