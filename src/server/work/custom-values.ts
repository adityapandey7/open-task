// What a task holds for each custom field (E08 S69). Reading is for staff who
// may see the task, in an Advanced workspace; a change needs customvalue.edit
// (whoever can edit the task), is checked again inside its own transaction,
// validated by the field's type and logged as `custom:<fieldId>` with the old
// and new value. A Client never reaches any of this: the portal reads through
// its own whitelists and this file is not among them. No Next.js imports.
import {
  checkValue,
  valueShown,
  type ValueField,
} from "../../lib/custom-values";
import type { FieldType } from "../../lib/custom-fields";
import { localFullWeekdayDay } from "../../lib/dates";
import { taskNumber } from "../../lib/task";
import { advancedModeOn } from "../../lib/workspace-mode";
import {
  forWorkspace,
  type CustomFieldRecord,
  type CustomValueRecord,
  type ScopedData,
} from "../data";
import { can } from "../policy/permissions";
import { recordChanges, type Change } from "./activity";
import type { Db, WorkActor } from "./actor";
import { failReadForTest } from "../jobs/test-clock";
import { findVisibleTask, holdVisibleTask } from "./tasks";

export interface PanelValue {
  /** As stored: the text, "150000", "2027-01-04" or an option id. */
  stored: string;
  /** As people read it: "150,000", "Mon 4 Jan 2027", the option's name. */
  shown: string;
  /** A dropdown value whose option was archived since. */
  optionRetired: boolean;
}

export interface PanelField {
  id: string;
  name: string;
  type: FieldType;
  /** Active options in order; what the editor offers. */
  options: { id: string; name: string }[];
  value: PanelValue | null;
  /** Set for an archived field that holds a value on this task. */
  archived: { on: string; by: string | null } | null;
}

export type CustomPanel =
  /** Nothing to draw: Simple mode, a Client, or a task the actor cannot see. */
  | null
  /** Advanced mode, but no field is defined yet. */
  | { status: "none"; admin: boolean; adminName: string | null }
  | {
      status: "ok";
      /** The actor may fill and change values. */
      edit: boolean;
      /** For the read-only line: who to ask. */
      owner: string;
      managers: string[];
      fields: PanelField[];
      /** Archived fields that hold a value on this task, read only. */
      archived: PanelField[];
    };

const valueField = (field: CustomFieldRecord): ValueField => ({
  id: field.id,
  name: field.name,
  type: field.type,
  options: field.options.map((option) => ({
    id: option.id,
    name: option.name,
    retired: option.retiredAt !== null,
  })),
});

function panelValue(
  field: CustomFieldRecord,
  held: CustomValueRecord | undefined,
): PanelValue | null {
  if (!held) return null;
  const stored =
    held.text ?? held.number ?? held.day ?? held.optionId ?? null;
  if (stored === null) return null;
  const option = field.options.find((candidate) => candidate.id === held.optionId);
  return {
    stored,
    shown: valueShown(valueField(field), stored),
    optionRetired: option ? option.retiredAt !== null : false,
  };
}

const panelField = (
  field: CustomFieldRecord,
  held: CustomValueRecord | undefined,
): PanelField => ({
  id: field.id,
  name: field.name,
  type: field.type,
  options: field.options
    .filter((option) => option.retiredAt === null)
    .map(({ id, name }) => ({ id, name })),
  value: panelValue(field, held),
  archived: field.archivedAt
    ? {
        on: localFullWeekdayDay(field.archivedAt),
        by: field.archivedByName,
      }
    : null,
});

const named = (person: { name: string | null; email: string }) =>
  person.name?.trim() || person.email;

/** The Custom fields card of a task the actor may see; null when none is drawn. */
export async function getCustomPanel(
  actor: WorkActor,
  key: unknown,
  db?: Db,
): Promise<CustomPanel> {
  if (actor.role === "CLIENT") return null;
  const data = forWorkspace(actor, db);
  const [found, workspace] = await Promise.all([
    findVisibleTask(actor, key, data),
    data.workspace.get(),
  ]);
  if (!found || !advancedModeOn(workspace)) return null;
  const fields = await data.customFields.list();
  if (fields.length === 0) {
    const admin = actor.role === "ADMIN";
    let adminName: string | null = null;
    if (!admin) {
      const people = await data.members.people();
      const first = people.find(
        (person) => person.role === "ADMIN" && person.deactivatedAt === null,
      );
      adminName = first ? named(first) : null;
    }
    return { status: "none", admin, adminName };
  }
  const values = await data.customValues.forTask(found.task.id);
  // Under the e2e flag only: a text value with this content makes the read
  // fail, so a test can see the load-failed state and Try again.
  for (const value of values) if (value.text) failReadForTest(value.text);
  const byField = new Map(values.map((value) => [value.fieldId, value]));
  const edit = can(actor, "customvalue.edit", found.facts);
  const people = edit ? [] : await data.members.people();
  const managers = people
    .filter((person) => (found.task.client?.managerIds ?? []).includes(person.id))
    .map(named);
  return {
    status: "ok",
    edit,
    owner: named(found.task.owner),
    managers,
    fields: fields
      .filter((field) => field.archivedAt === null)
      .map((field) => panelField(field, byField.get(field.id))),
    archived: fields
      .filter((field) => field.archivedAt !== null && byField.has(field.id))
      .map((field) => panelField(field, byField.get(field.id))),
  };
}

export type SetValueOutcome =
  /** No such task for this person, or they may not edit it (any more). */
  | { status: "denied" }
  /** The field is gone, archived, or Advanced mode was switched off: nothing saved. */
  | { status: "changed" }
  | { status: "invalid"; error: string }
  | { status: "ok"; changed: boolean; value: PanelValue | null };

/**
 * Sets, changes or (with `null`) clears one field of one task. A repeat of the
 * value already stored changes and logs nothing, so a retry cannot log twice.
 */
export async function setCustomValue(
  actor: WorkActor,
  key: unknown,
  fieldId: unknown,
  input: unknown,
  db?: Db,
): Promise<SetValueOutcome> {
  if (typeof fieldId !== "string") throw new TypeError("Not a field.");
  if (input !== null && typeof input !== "string") throw new TypeError("Not a value.");
  const number = taskNumber(key);
  if (number === null || actor.role === "CLIENT") return { status: "denied" };
  return forWorkspace(actor, db).transaction(
    async (tx): Promise<SetValueOutcome> => {
      const held = await holdVisibleTask(actor, number, tx);
      if (!held || !can(actor, "customvalue.edit", held.facts)) {
        return { status: "denied" };
      }
      if (!advancedModeOn(await tx.workspace.get())) return { status: "changed" };
      const field = await tx.customFields.find(fieldId);
      if (!field || field.archivedAt !== null) return { status: "changed" };
      const checked = checkValue(valueField(field), input);
      if (checked.status === "malformed") throw new TypeError("Not a value.");
      if (checked.status === "invalid") return checked;
      const before = await tx.customValues.find(held.task.id, field.id);
      const was =
        before === null
          ? null
          : (before.text ?? before.number ?? before.day ?? before.optionId);
      const now = checked.status === "clear" ? null : checked.stored;
      if (was === now) {
        return {
          status: "ok",
          changed: false,
          value: panelValue(field, before ?? undefined),
        };
      }
      if (checked.status === "clear") {
        await tx.customValues.clear(held.task.id, field.id);
      } else {
        await tx.customValues.set(held.task.id, field.id, checked.write);
      }
      await log(tx, actor, held.task.id, {
        field: `custom:${field.id}`,
        oldValue: was,
        newValue: now,
      });
      const after = await tx.customValues.find(held.task.id, field.id);
      return {
        status: "ok",
        changed: true,
        value: panelValue(field, after ?? undefined),
      };
    },
  );
}

const log = (
  tx: ScopedData,
  actor: WorkActor,
  taskId: string,
  change: Change,
) =>
  recordChanges(
    tx,
    { actorId: actor.membershipId, source: "APP" },
    { entityType: "task", entityId: taskId },
    [change],
  );
