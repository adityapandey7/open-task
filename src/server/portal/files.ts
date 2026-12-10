// The file of a version the team shared with the viewer's company (S36). Who is
// asking and whether the task is the company's and Shared is checked on every
// request; a version that was never shared, another company's, another
// workspace's and a link all answer null alike. No Next.js imports.
import { extensionOf, FILE_TYPES } from "../../lib/deliverable";
import { isInline } from "../../lib/portal-approvals";
import { forWorkspace } from "../data";
import { can } from "../policy/permissions";
import { defaultStorage, type FileStorage } from "../storage";
import type { Db, WorkActor } from "../work/actor";
import { findVisibleTask } from "../work/tasks";
import { clientScope } from "./scope";

export async function openPortalFile(
  actor: WorkActor,
  key: unknown,
  versionId: unknown,
  db?: Db,
  storage: () => FileStorage = defaultStorage,
) {
  if (!clientScope(actor) || typeof versionId !== "string") return null;
  const data = forWorkspace(actor, db);
  const found = await findVisibleTask(actor, key, data, "client");
  if (!found || !can(actor, "task.view", found.facts)) return null;
  // Only the shared versions are even read.
  const shared = await data.deliverables.versions(found.task.id, {
    shared: true,
  });
  const row = shared.find((version) => version.id === versionId);
  if (!row || !row.storageKey || !row.fileName) return null;
  const extension = extensionOf(row.fileName);
  return {
    fileName: row.fileName,
    contentType: extension
      ? FILE_TYPES[extension].mime
      : "application/octet-stream",
    /** Whether the page may show it in place (an image or a PDF). */
    inline: isInline(row.fileName),
    ...(await storage().read(row.storageKey)),
  };
}
