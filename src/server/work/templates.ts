// Applying an industry template (E09 S70). One workspace transaction, Admin
// only (checked here and again against the database), all or nothing. Nothing
// existing is overwritten or duplicated: statuses, fields, the client, projects
// and starter tasks are matched by name ignoring case and kept as they are. If
// a field is created, Advanced mode is turned on and the result says so. No
// Next.js imports.
import { checkClientName } from "../../lib/client-work";
import { checkItemText } from "../../lib/checklist";
import { MAX_FIELDS, nameKey } from "../../lib/custom-fields";
import { MAX_STATUSES, insertionIndex } from "../../lib/status";
import {
  findTemplate,
  needsClient,
  TEMPLATES,
  type TemplateDefinition,
} from "../../lib/templates";
import { checkTask } from "../../lib/task";
import { advancedModeOn } from "../../lib/workspace-mode";
import { templateModeKey } from "../../lib/templates/setup";
import { forWorkspace, type ScopedData, type StatusRecord } from "../data";
import { can } from "../policy/permissions";
import { recordChanges } from "./activity";
import type { Db, WorkActor } from "./actor";
import { workspaceStatuses } from "./statuses";
import { insertTask } from "./tasks";

/** What was added and what was already there, as counts. */
export interface TemplateCounts {
  statuses: number;
  projects: number;
  fields: number;
  tasks: number;
}

export type ApplyOutcome =
  /** Not an Admin (also for an Admin removed since the page loaded). */
  | { status: "denied" }
  /** No template has this id. */
  | { status: "unknown" }
  /** The client name is empty or too long. */
  | { status: "invalid"; error: string }
  /** The template would pass 20 statuses or 20 active custom fields. */
  | { status: "limit"; what: "statuses" | "fields"; max: number }
  | {
      status: "ok";
      templateId: string;
      templateName: string;
      version: number;
      /** The client the projects went under; null when the template has none. */
      client: { name: string; created: boolean } | null;
      created: TemplateCounts;
      /** Matched by name and left exactly as they were. */
      kept: TemplateCounts;
      /** True only if this call switched the workspace from Simple to Advanced. */
      advancedModeTurnedOn: boolean;
      /** Nothing was created: the template had been applied already. */
      already: boolean;
      /** The names behind `created` and `kept`, in the template's order (S71). */
      names: { created: TemplateNames; kept: TemplateNames };
      /** The template's first project, for "Open <project>"; null with none. */
      firstProject: { id: string; name: string } | null;
    };

/** Names of what an apply touched, by kind. */
export interface TemplateNames {
  statuses: string[];
  projects: string[];
  fields: string[];
  tasks: string[];
}

export interface ApplyOptions {
  /** The clock; tests pass theirs. */
  now?: Date;
  /** The templates to look in; the code's own by default. Tests pass theirs. */
  registry?: readonly TemplateDefinition[];
  /** Runs after the statuses are written: tests throw here to prove rollback. */
  afterStatuses?: () => void;
}

const none = (): TemplateCounts => ({
  statuses: 0,
  projects: 0,
  fields: 0,
  tasks: 0,
});
const noNames = (): TemplateNames => ({
  statuses: [],
  projects: [],
  fields: [],
  tasks: [],
});

/**
 * A template that turned Advanced mode on tells every active Admin (the one
 * who applied it too): a notice for Workspace mode, which each Admin dismisses
 * on their own, and an in-app notification (no email). Written in the same
 * transaction, so a rolled-back apply tells nobody. Clients and other roles
 * are never told.
 */
async function tellAdmins(
  tx: ScopedData,
  template: TemplateDefinition,
  fieldCount: number,
  now: Date,
): Promise<void> {
  const admins = (await tx.members.people())
    .filter((person) => person.role === "ADMIN" && person.deactivatedAt === null)
    .map((person) => person.id);
  await tx.modeNotices.createFor(admins, {
    templateId: template.id,
    templateName: template.name,
    fieldCount,
  });
  await tx.notifications.insertMany(
    admins.map((recipientId) => ({
      recipientId,
      event: "TEMPLATE_MODE" as const,
      taskId: null,
      actorId: null,
      dedupeKey: templateModeKey(template.id, String(now.getTime())),
      inApp: true,
    })),
    now,
  );
}

export async function applyTemplate(
  actor: WorkActor,
  id: unknown,
  input: { clientName?: unknown },
  db?: Db,
  options: ApplyOptions = {},
): Promise<ApplyOutcome> {
  if (!can(actor, "template.apply")) return { status: "denied" };
  if (typeof id !== "string") throw new TypeError("Not a template.");
  const template = findTemplate(id, options.registry ?? TEMPLATES);
  if (!template) return { status: "unknown" };

  let clientName: string | null = null;
  if (needsClient(template)) {
    const checked = checkClientName(input.clientName);
    if (checked.status === "malformed") throw new TypeError("Not a name.");
    if (checked.status === "invalid") {
      return { status: "invalid", error: checked.error };
    }
    clientName = checked.name;
  }

  return forWorkspace(actor, db).transaction(
    async (tx): Promise<ApplyOutcome> => {
      // First, as for every task and settings write.
      await tx.tasks.holdNumbering();
      const asking = await tx.members.hold(actor.membershipId);
      if (asking?.deactivatedAt !== null || asking.role !== actor.role) {
        return { status: "denied" };
      }
      const created = none();
      const kept = none();
      const madeNames = noNames();
      const keptNames = noNames();

      // Statuses: only the missing ones, after the last of their category.
      const existing = await workspaceStatuses(tx);
      const have = new Set(existing.map((s) => nameKey(s.name)));
      const missing = template.statuses.filter((s) => !have.has(nameKey(s.name)));
      if (existing.length + missing.length > MAX_STATUSES) {
        return { status: "limit", what: "statuses", max: MAX_STATUSES };
      }

      // Fields: matched by name among all fields, archived ones too.
      const fields = await tx.customFields.list();
      const known = new Set(fields.map((f) => nameKey(f.name)));
      const newFields = template.fields.filter((f) => !known.has(nameKey(f.name)));
      const active = fields.filter((f) => f.archivedAt === null).length;
      if (active + newFields.length > MAX_FIELDS) {
        return { status: "limit", what: "fields", max: MAX_FIELDS };
      }

      type Slot = Pick<StatusRecord, "id" | "name" | "category" | "position"> & {
        fresh: boolean;
      };
      const order: Slot[] = existing.map((s) => ({ ...s, fresh: false }));
      for (const status of missing) {
        order.splice(insertionIndex(order, status.category), 0, {
          id: "",
          name: status.name,
          category: status.category,
          position: 0,
          fresh: true,
        });
      }
      for (const [index, slot] of order.entries()) {
        if (slot.fresh) {
          await tx.statuses.create({
            name: slot.name,
            category: slot.category,
            position: index + 1,
          });
        } else if (slot.position !== index + 1) {
          await tx.statuses.place(slot.id, index + 1);
        }
      }
      created.statuses = missing.length;
      kept.statuses = template.statuses.length - missing.length;
      for (const status of template.statuses) {
        (have.has(nameKey(status.name)) ? keptNames : madeNames).statuses.push(
          status.name,
        );
      }
      options.afterStatuses?.();

      for (const [index, field] of newFields.entries()) {
        const { id: fieldId } = await tx.customFields.create({
          name: field.name,
          type: field.type,
          position: active + index + 1,
          createKey: null,
        });
        const now = new Date();
        for (const [at, option] of (field.options ?? []).entries()) {
          await tx.customFields.createOption(fieldId, {
            name: option,
            position: at + 1,
            retired: false,
            now,
          });
        }
      }
      created.fields = newFields.length;
      kept.fields = template.fields.length - newFields.length;
      for (const field of template.fields) {
        (known.has(nameKey(field.name)) ? keptNames : madeNames).fields.push(
          field.name,
        );
      }

      // The client and projects.
      let client: { name: string; created: boolean } | null = null;
      const projectIds = new Map<string, { id: string; fresh: boolean }>();
      let clientId = "";
      if (clientName !== null) {
        const found = await tx.clients.findByName(clientName);
        const record = found ?? (await tx.clients.create(clientName));
        client = { name: record.name, created: found === null };
        clientId = record.id;
        for (const name of template.projects) {
          const project = await tx.projects.findByName(clientId, name);
          if (project) {
            projectIds.set(name, { id: project.id, fresh: false });
            kept.projects += 1;
            keptNames.projects.push(name);
          } else {
            const made = await tx.projects.create(clientId, name);
            projectIds.set(name, { id: made.id, fresh: true });
            created.projects += 1;
            madeNames.projects.push(name);
          }
        }
      }

      // Starter tasks and their SOP checklists, skipping a title already there.
      const statusId = (await tx.statuses.list())[0]?.id ?? "";
      if (statusId === "") throw new Error("A workspace has no status.");
      for (const task of template.tasks) {
        const project = projectIds.get(task.project);
        if (!project) throw new Error("A starter task has no project.");
        if (!project.fresh) {
          const titles = new Set(
            (
              await tx.tasks.page(
                { inProjects: [project.id] },
                { latestFirst: false, skip: 0, take: 1000 },
              )
            ).map((line) => nameKey(line.title)),
          );
          if (titles.has(nameKey(task.title))) {
            kept.tasks += 1;
            keptNames.tasks.push(task.title);
            continue;
          }
        }
        const checked = checkTask({
          title: task.title,
          description: "",
          clientId,
          projectId: project.id,
          ownerId: actor.membershipId,
          statusId,
          priority: "MEDIUM",
          startDate: "",
          dueDate: "",
        });
        if (checked.status !== "ok") throw new Error("A starter task is invalid.");
        const made = await insertTask(actor, tx, checked.values, {});
        if (made.status !== "ok") throw new Error("A starter task was refused.");
        for (const step of task.checklist) {
          const text = checkItemText(step);
          if (text.status !== "ok") throw new Error("A checklist step is invalid.");
          const item = await tx.checklist.add(made.id, text.value);
          await recordChanges(
            tx,
            { actorId: actor.membershipId, source: "APP" },
            { entityType: "task", entityId: made.id },
            [{ field: "checklist", oldValue: null, newValue: item.text }],
          );
        }
        created.tasks += 1;
        madeNames.tasks.push(task.title);
      }

      // Custom fields only show in Advanced mode, so a created field turns it on.
      let advancedModeTurnedOn = false;
      if (created.fields > 0 && !advancedModeOn(await tx.workspace.get())) {
        await tx.workspace.update({ advancedMode: true });
        advancedModeTurnedOn = true;
        await tellAdmins(tx, template, created.fields, options.now ?? new Date());
      }

      return {
        status: "ok",
        templateId: template.id,
        templateName: template.name,
        version: template.version,
        client,
        created,
        kept,
        advancedModeTurnedOn,
        names: { created: madeNames, kept: keptNames },
        firstProject: template.projects[0]
          ? {
              id: projectIds.get(template.projects[0])?.id ?? "",
              name: template.projects[0],
            }
          : null,
        already:
          created.statuses +
            created.projects +
            created.fields +
            created.tasks ===
          0,
      };
    },
  );
}
