// Which fields of one task someone may change. Pure: no I/O.
import { EDITABLE_FIELDS, type EditableField } from "../../lib/task";
import { can, type Action, type Facts, type Role } from "./permissions";

/** Every action listed is needed. */
const NEEDS: Record<EditableField, Action[]> = {
  title: ["task.editDetails"],
  description: ["task.editDetails"],
  // A Member may assign what they create, but not reassign it afterwards.
  ownerId: ["task.editDetails", "task.assign"],
  statusId: ["task.editStatus"],
  priority: ["task.editDetails"],
  startDate: ["task.editDates"],
  dueDate: ["task.editDates"],
  visibility: ["task.editDetails"],
};

export const editableFields = (
  actor: { role: Role },
  facts: Facts,
): EditableField[] =>
  EDITABLE_FIELDS.filter((field) =>
    NEEDS[field].every((action) => can(actor, action, facts)),
  );
