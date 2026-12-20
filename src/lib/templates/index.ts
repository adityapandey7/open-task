// Industry templates (E09 S70): typed data, versioned in code, checked by
// `checkTemplate` before anything is applied. Pure: no I/O, no framework. The
// two launch templates (S72, S73) live in marketing.ts and design-dev.ts.
import { checkProjectName } from "../client-work";
import { CHECKLIST_MAX_ITEMS, checkItemText } from "../checklist";
import { checkField, MAX_FIELDS, nameKey, type FieldType } from "../custom-fields";
import { checkStatusName, type Category } from "../status";
import { checkTask } from "../task";
import { DESIGN_DEV_TEMPLATE } from "./design-dev";
import { MARKETING_TEMPLATE } from "./marketing";

export interface TemplateStatus {
  name: string;
  category: Category;
}

export interface TemplateField {
  name: string;
  type: FieldType;
  /** Dropdown only. */
  options?: string[];
}

/** A starter task: Internal, first status, owned by the Admin, no due date. */
export interface TemplateTask {
  title: string;
  /** One of the template's project names. */
  project: string;
  /** The SOP: its steps in order. */
  checklist: string[];
}

export interface TemplateDefinition {
  /** Stable key, for example "marketing-agency". */
  id: string;
  /** Raised whenever the content changes. */
  version: number;
  name: string;
  /** One or two sentences for the picker card (E09 S71). */
  description?: string;
  statuses: TemplateStatus[];
  projects: string[];
  fields: TemplateField[];
  tasks: TemplateTask[];
}

/** Limits a template must keep (the launch templates stay well under them). */
export const TEMPLATE_LIMITS = {
  statuses: 6,
  projects: 5,
  fields: MAX_FIELDS,
  tasks: 10,
} as const;

/** The templates offered: the two launch templates (S72, S73). */
export const TEMPLATES: readonly TemplateDefinition[] = [
  MARKETING_TEMPLATE,
  DESIGN_DEV_TEMPLATE,
];

export const findTemplate = (
  id: unknown,
  registry: readonly TemplateDefinition[] = TEMPLATES,
): TemplateDefinition | null =>
  typeof id === "string"
    ? (registry.find((template) => template.id === id) ?? null)
    : null;

/** Whether a template needs a client company to put its projects under. */
export const needsClient = (template: TemplateDefinition) =>
  template.projects.length > 0;

function duplicates(names: readonly string[]): string[] {
  const seen = new Set<string>();
  const again: string[] = [];
  for (const name of names) {
    const key = nameKey(name);
    if (seen.has(key) && !again.includes(name)) again.push(name);
    seen.add(key);
  }
  return again;
}

/** What is wrong with a template, in words for a developer; empty when valid. */
export function checkTemplate(template: TemplateDefinition): string[] {
  const problems: string[] = [];
  const at = `Template ${template.id}`;
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(template.id)) {
    problems.push(`${at}: the id must be lowercase words joined by hyphens.`);
  }
  if (!Number.isInteger(template.version) || template.version < 1) {
    problems.push(`${at}: the version must be a whole number from 1.`);
  }
  if (template.name.trim() === "") problems.push(`${at}: it needs a name.`);
  if (template.description !== undefined && template.description.length > 200) {
    problems.push(`${at}: the description is at most 200 characters.`);
  }

  const { statuses, projects, fields, tasks } = template;
  for (const [list, max, label] of [
    [statuses, TEMPLATE_LIMITS.statuses, "statuses"],
    [projects, TEMPLATE_LIMITS.projects, "projects"],
    [fields, TEMPLATE_LIMITS.fields, "fields"],
    [tasks, TEMPLATE_LIMITS.tasks, "starter tasks"],
  ] as const) {
    if (list.length > max) {
      problems.push(`${at}: at most ${max} ${label}, not ${list.length}.`);
    }
  }

  for (const status of statuses) {
    if (checkStatusName(status.name).status !== "ok") {
      problems.push(`${at}: "${status.name}" is not a valid status name.`);
    }
  }
  for (const name of duplicates(statuses.map((s) => s.name))) {
    problems.push(`${at}: the status "${name}" is listed twice.`);
  }

  for (const name of projects) {
    if (checkProjectName(name).status !== "ok") {
      problems.push(`${at}: "${name}" is not a valid project name.`);
    }
  }
  for (const name of duplicates(projects)) {
    problems.push(`${at}: the project "${name}" is listed twice.`);
  }

  for (const field of fields) {
    const check = checkField({
      name: field.name,
      type: field.type,
      options: field.options?.map((name) => ({ id: null, name })),
      creating: true,
    });
    if (check.status !== "ok") {
      problems.push(`${at}: the field "${field.name}" is not valid.`);
    }
    if (field.type !== "DROPDOWN" && field.options) {
      problems.push(`${at}: only a dropdown field has options ("${field.name}").`);
    }
  }
  for (const name of duplicates(fields.map((f) => f.name))) {
    problems.push(`${at}: the field "${name}" is listed twice.`);
  }

  for (const task of tasks) {
    const checked = checkTask({
      title: task.title,
      description: "",
      clientId: "x",
      projectId: "x",
      ownerId: "x",
      statusId: "x",
      priority: "MEDIUM",
      startDate: "",
      dueDate: "",
    });
    if (checked.status !== "ok") {
      problems.push(`${at}: "${task.title}" is not a valid task title.`);
    }
    if (!projects.includes(task.project)) {
      problems.push(`${at}: "${task.title}" names a project the template lacks.`);
    }
    if (task.checklist.length > CHECKLIST_MAX_ITEMS) {
      problems.push(`${at}: "${task.title}" has too many checklist items.`);
    }
    for (const step of task.checklist) {
      if (checkItemText(step).status !== "ok") {
        problems.push(`${at}: "${task.title}" has an invalid step "${step}".`);
      }
    }
  }
  for (const title of duplicates(
    tasks.map((task) => `${task.project}/${task.title}`),
  )) {
    problems.push(`${at}: the starter task "${title}" is listed twice.`);
  }
  return problems;
}
