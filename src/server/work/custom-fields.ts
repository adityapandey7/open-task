// Custom field definitions (E08 S68). Every function checks customfield.manage
// (Admin) itself; every write re-checks it against the database, and that
// Advanced mode is on, inside the transaction that also holds the workspace
// lock, so a role or mode changed while the page was open is refused. No
// Next.js imports.
import { viewsUsing } from "../../lib/custom-values";
import { advancedModeOn } from "../../lib/workspace-mode";
import {
  checkField,
  MAX_FIELDS,
  MAX_OPTIONS,
  nameKey,
  nameTaken,
  NAME_TAKEN_ARCHIVED,
  OPTIONS_FULL,
  type FieldProblems,
  type FieldType,
} from "../../lib/custom-fields";
import {
  forWorkspace,
  NameTakenError,
  type CustomFieldRecord,
  type CustomUsage,
  type ScopedData,
} from "../data";
import { can } from "../policy/permissions";
import type { Db, WorkActor } from "./actor";

export interface OptionView {
  id: string;
  name: string;
  retired: boolean;
  /** Tasks holding it. */
  tasks: number;
}

export interface FieldView {
  id: string;
  name: string;
  type: FieldType;
  /** 1-based place among the active fields; 0 for an archived field. */
  place: number;
  options: OptionView[];
  /** Tasks holding a value (E08 S69). */
  tasks: number;
  /** Saved views that filter by it (E08 S69). */
  views: number;
  archivedAt: Date | null;
  archivedByName: string | null;
}

export type CustomFieldsPage =
  /** Not an Admin. */
  | { status: "denied" }
  /** Simple mode: the page explains and offers the switch. */
  | { status: "simple"; kept: number }
  | { status: "ok"; active: FieldView[]; archived: FieldView[] };

/** What the page counts: tasks holding values, saved views with a filter. */
interface Counts {
  usage: CustomUsage;
  views: Record<string, number>;
}

async function countsOf(data: Pick<ScopedData, "customValues" | "savedViews">): Promise<Counts> {
  const [usage, queries] = await Promise.all([
    data.customValues.usage(),
    data.savedViews.customFilterQueries(),
  ]);
  return { usage, views: viewsUsing(queries).byField };
}

const view = (
  field: CustomFieldRecord,
  place: number,
  { usage, views }: Counts,
): FieldView => ({
  id: field.id,
  name: field.name,
  type: field.type,
  place,
  options: field.options.map((option) => ({
    id: option.id,
    name: option.name,
    retired: option.retiredAt !== null,
    tasks: usage.options[option.id] ?? 0,
  })),
  tasks: usage.fields[field.id] ?? 0,
  views: views[field.id] ?? 0,
  archivedAt: field.archivedAt,
  archivedByName: field.archivedByName,
});

export async function getCustomFields(
  actor: WorkActor,
  db?: Db,
): Promise<CustomFieldsPage> {
  if (!can(actor, "customfield.manage")) return { status: "denied" };
  const data = forWorkspace(actor, db);
  const [workspace, fields] = await Promise.all([
    data.workspace.get(),
    data.customFields.list(),
  ]);
  if (!advancedModeOn(workspace)) {
    return { status: "simple", kept: fields.length };
  }
  const counts = await countsOf(data);
  const live = fields.filter((field) => field.archivedAt === null);
  return {
    status: "ok",
    active: live.map((field, index) => view(field, index + 1, counts)),
    archived: fields
      .filter((field) => field.archivedAt !== null)
      .map((field) => view(field, 0, counts)),
  };
}

/** One field for the edit page; the same outcomes as the list. */
export type CustomFieldPage =
  | { status: "denied" }
  | { status: "simple"; kept: number }
  | { status: "missing" }
  | { status: "ok"; field: FieldView; count: number };

export async function getCustomField(
  actor: WorkActor,
  id: string,
  db?: Db,
): Promise<CustomFieldPage> {
  const page = await getCustomFields(actor, db);
  if (page.status !== "ok") return page;
  const field = page.active.find((candidate) => candidate.id === id);
  return field
    ? { status: "ok", field, count: page.active.length }
    : { status: "missing" };
}

type Refused =
  | { status: "denied" }
  /** Advanced mode was switched off. */
  | { status: "simple" }
  /** The field is gone, archived, or changed under the page. Nothing was saved. */
  | { status: "changed" };

type Invalid = { status: "invalid"; problems: FieldProblems };

const nameProblem = (text: string): Invalid => ({
  status: "invalid",
  problems: { option: {}, name: text, summary: [{ target: "name", text }] },
});

const optionsProblem = (text: string): Invalid => ({
  status: "invalid",
  problems: {
    option: {},
    options: text,
    summary: [{ target: "options", text }],
  },
});

/** Runs `work` under the workspace lock, with the role and mode checked again. */
async function change<Result>(
  actor: WorkActor,
  db: Db | undefined,
  work: (tx: ScopedData, fields: CustomFieldRecord[]) => Promise<Result>,
): Promise<Result | Refused> {
  if (!can(actor, "customfield.manage")) return { status: "denied" };
  return forWorkspace(actor, db).transaction(
    async (tx): Promise<Result | Refused> => {
      await tx.tasks.holdNumbering();
      const asking = await tx.members.hold(actor.membershipId);
      if (asking?.deactivatedAt !== null || asking.role !== actor.role) {
        return { status: "denied" };
      }
      if (!advancedModeOn(await tx.workspace.get())) {
        return { status: "simple" };
      }
      return work(tx, await tx.customFields.list());
    },
  );
}

const activeOf = (fields: readonly CustomFieldRecord[]) =>
  fields.filter((field) => field.archivedAt === null);

/** Numbers the active fields 1, 2, 3... writing only what differs. */
async function renumber(
  tx: ScopedData,
  fields: readonly CustomFieldRecord[],
): Promise<void> {
  for (const [index, field] of fields.entries()) {
    if (field.position !== index + 1) await tx.customFields.place(field.id, index + 1);
  }
}

/** The clash of a name with any field, archived ones included. */
function clash(
  fields: readonly CustomFieldRecord[],
  name: string,
  except?: string,
): Invalid | null {
  const same = fields.find(
    (field) => field.id !== except && nameKey(field.name) === nameKey(name),
  );
  if (!same) return null;
  return nameProblem(
    same.archivedAt === null ? nameTaken(same.name) : NAME_TAKEN_ARCHIVED,
  );
}

/** The citext index is the last word: a clash the check above it missed. */
async function orTaken(work: Promise<unknown>, name: string): Promise<Invalid | null> {
  try {
    await work;
    return null;
  } catch (error) {
    if (error instanceof NameTakenError) return nameProblem(nameTaken(name));
    throw error;
  }
}

export type CreateOutcome =
  | Refused
  | Invalid
  /** 20 active fields already. */
  | { status: "limit" }
  | { status: "ok"; id: string; name: string; already: boolean };

/**
 * Defines a field. `key` is a one-time key from the form: a retry with the key
 * of a field already made reports that field instead of a name clash.
 */
export async function createCustomField(
  actor: WorkActor,
  input: { name: unknown; type: unknown; options?: unknown; key?: unknown },
  db?: Db,
): Promise<CreateOutcome> {
  if (!can(actor, "customfield.manage")) return { status: "denied" };
  const key = input.key;
  if (key !== undefined && (typeof key !== "string" || !/^[\w-]{8,64}$/.test(key))) {
    throw new TypeError("Not a key.");
  }
  const check = checkField({ ...input, creating: true });
  if (check.status === "malformed") throw new TypeError("Not a field.");
  if (check.status === "invalid") return check;
  const { name, type, options } = check;
  return change(actor, db, async (tx, fields): Promise<CreateOutcome> => {
    if (key) {
      const made = await tx.customFields.findByKey(key);
      if (made) {
        return { status: "ok", id: made.id, name: made.name, already: true };
      }
    }
    if (activeOf(fields).length >= MAX_FIELDS) return { status: "limit" };
    const taken = clash(fields, name);
    if (taken) return taken;
    const position = Math.max(0, ...fields.map((field) => field.position)) + 1;
    let id = "";
    const refused = await orTaken(
      (async () => {
        id = (
          await tx.customFields.create({
            name,
            type,
            position,
            createKey: key ?? null,
          })
        ).id;
        const now = new Date();
        for (const [index, option] of options.entries()) {
          await tx.customFields.createOption(id, {
            name: option.name,
            position: index + 1,
            retired: false,
            now,
          });
        }
      })(),
      name,
    );
    if (refused) return refused;
    return { status: "ok", id, name, already: false };
  });
}

export type UpdateOutcome =
  | Refused
  | Invalid
  | { status: "ok"; id: string; name: string };

/**
 * Renames a field and, for a dropdown, saves its options as listed: the order
 * sent is the order kept. An option left out is removed if no task holds it and
 * retired if one does; the type never changes.
 */
export async function updateCustomField(
  actor: WorkActor,
  id: unknown,
  input: { name: unknown; options?: unknown },
  db?: Db,
): Promise<UpdateOutcome> {
  if (!can(actor, "customfield.manage")) return { status: "denied" };
  if (typeof id !== "string") throw new TypeError("Not a field.");
  return change(actor, db, async (tx, fields): Promise<UpdateOutcome> => {
    const field = activeOf(fields).find((candidate) => candidate.id === id);
    if (!field) return { status: "changed" };
    const check = checkField({
      name: input.name,
      type: field.type,
      options: input.options,
      creating: false,
    });
    if (check.status === "malformed") throw new TypeError("Not a field.");
    if (check.status === "invalid") return check;
    const taken = clash(fields, check.name, field.id);
    if (taken) return taken;
    if (field.name !== check.name) {
      const refused = await orTaken(
        tx.customFields.rename(field.id, check.name),
        check.name,
      );
      if (refused) return refused;
    }
    if (field.type !== "DROPDOWN") {
      return { status: "ok", id: field.id, name: check.name };
    }

    const stored = new Map(field.options.map((option) => [option.id, option]));
    const sent = new Set<string>();
    for (const option of check.options) {
      if (option.id === null) continue;
      if (!stored.has(option.id) || sent.has(option.id)) {
        return { status: "changed" };
      }
      sent.add(option.id);
    }
    // An option a task holds is retired, never removed (E08 S69 fills this in).
    const usage = await tx.customValues.usage();
    const used = new Set(Object.keys(usage.options));
    const left = field.options.filter(
      (option) => !sent.has(option.id) && used.has(option.id),
    );
    if (check.options.length + left.length > MAX_OPTIONS) {
      return optionsProblem(OPTIONS_FULL);
    }
    const now = new Date();
    let position = 0;
    for (const option of check.options) {
      position += 1;
      const before = option.id === null ? undefined : stored.get(option.id);
      if (before) {
        const retiredAt = option.retired ? (before.retiredAt ?? now) : null;
        await tx.customFields.updateOption(field.id, before.id, {
          name: option.name,
          position,
          retiredAt,
        });
      } else {
        await tx.customFields.createOption(field.id, {
          name: option.name,
          position,
          retired: option.retired,
          now,
        });
      }
    }
    for (const option of field.options) {
      if (sent.has(option.id)) continue;
      if (used.has(option.id)) {
        position += 1;
        await tx.customFields.updateOption(field.id, option.id, {
          name: option.name,
          position,
          retiredAt: option.retiredAt ?? now,
        });
      } else {
        await tx.customFields.removeOption(field.id, option.id);
      }
    }
    return { status: "ok", id: field.id, name: check.name };
  });
}

export type MoveOutcome = Refused | { status: "ok"; moved: boolean };

/** One place up or down among the active fields; the order is saved at once. */
export async function moveCustomField(
  actor: WorkActor,
  id: unknown,
  direction: unknown,
  db?: Db,
): Promise<MoveOutcome> {
  if (!can(actor, "customfield.manage")) return { status: "denied" };
  if (typeof id !== "string") throw new TypeError("Not a field.");
  if (direction !== "up" && direction !== "down") {
    throw new TypeError("Not a direction.");
  }
  return change(actor, db, async (tx, fields): Promise<MoveOutcome> => {
    const active = activeOf(fields);
    const index = active.findIndex((field) => field.id === id);
    if (index < 0) return { status: "changed" };
    const to = index + (direction === "up" ? -1 : 1);
    if (to < 0 || to >= active.length) return { status: "ok", moved: false };
    const order = [...active];
    [order[index], order[to]] = [order[to]!, order[index]!];
    await renumber(tx, order);
    return { status: "ok", moved: true };
  });
}

export type ArchiveOutcome =
  | Refused
  | { status: "ok"; name: string; tasks: number };

/** Archives a field. Nothing is deleted; its values and its name are kept. */
export async function archiveCustomField(
  actor: WorkActor,
  id: unknown,
  db?: Db,
): Promise<ArchiveOutcome> {
  if (!can(actor, "customfield.manage")) return { status: "denied" };
  if (typeof id !== "string") throw new TypeError("Not a field.");
  return change(actor, db, async (tx, fields): Promise<ArchiveOutcome> => {
    const active = activeOf(fields);
    const field = active.find((candidate) => candidate.id === id);
    if (!field) return { status: "changed" };
    await tx.customFields.setArchived(field.id, {
      at: new Date(),
      by: actor.membershipId,
    });
    await renumber(
      tx,
      active.filter((candidate) => candidate.id !== field.id),
    );
    const usage = await tx.customValues.usage();
    return { status: "ok", name: field.name, tasks: usage.fields[field.id] ?? 0 };
  });
}

export type RestoreOutcome =
  | Refused
  | { status: "limit" }
  | { status: "ok"; name: string };

/** Puts an archived field back at the end of the active list. */
export async function restoreCustomField(
  actor: WorkActor,
  id: unknown,
  db?: Db,
): Promise<RestoreOutcome> {
  if (!can(actor, "customfield.manage")) return { status: "denied" };
  if (typeof id !== "string") throw new TypeError("Not a field.");
  return change(actor, db, async (tx, fields): Promise<RestoreOutcome> => {
    const field = fields.find((candidate) => candidate.id === id);
    if (!field || field.archivedAt === null) return { status: "changed" };
    const active = activeOf(fields);
    if (active.length >= MAX_FIELDS) return { status: "limit" };
    await tx.customFields.setArchived(field.id, null, active.length + 1);
    return { status: "ok", name: field.name };
  });
}
