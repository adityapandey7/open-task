// What the template picker says (E09 S71 mockup). Pure: no I/O, no framework.
import { checkClientName, NAME_MAX_LENGTH } from "../client-work";
import { MAX_STATUSES } from "../status";
import { nameKey } from "../custom-fields";
import { needsClient, type TemplateDefinition } from "./index";

const plural = (count: number, one: string, many = `${one}s`) =>
  `${count} ${count === 1 ? one : many}`;

/** "4 statuses, 2 projects, 4 fields, 2 checklists" (a checklist is one starter task's SOP). */
export function countsText(template: TemplateDefinition): string {
  const checklists = template.tasks.filter((task) => task.checklist.length > 0).length;
  return [
    plural(template.statuses.length, "status", "statuses"),
    plural(template.projects.length, "project"),
    plural(template.fields.length, "field"),
    plural(checklists, "checklist"),
  ].join(", ");
}

export const includesFields = (template: TemplateDefinition) =>
  template.fields.length > 0;

/** What the preview says about statuses: "adds 4, 11 of 20 in total". */
export function statusPlan(
  template: TemplateDefinition,
  existing: readonly string[],
): { adds: number; total: number; text: string } {
  const have = new Set(existing.map(nameKey));
  const adds = template.statuses.filter((s) => !have.has(nameKey(s.name))).length;
  const total = existing.length + adds;
  return { adds, total, text: `adds ${adds}, ${total} of ${MAX_STATUSES} in total` };
}

/** Whether applying would pass the status cap (the server checks too). */
export const passesStatusCap = (
  template: TemplateDefinition,
  existing: readonly string[],
) => statusPlan(template, existing).total > MAX_STATUSES;

export const CLIENT_NAME_PLACEHOLDER = "For example, Harbor Coffee Roasters";
export const CLIENT_NAME_HINT = (projects: number) =>
  `The ${projects} ${projects === 1 ? "project is" : "projects are"} created under this client. If a client with this name exists, it is reused.`;

/** The message under the client name field; null when it is fine. */
export function clientNameProblem(value: string): string | null {
  const checked = checkClientName(value);
  if (checked.status === "ok") return null;
  const length = [...value.trim()].length;
  if (length > NAME_MAX_LENGTH) {
    return `Use ${NAME_MAX_LENGTH} characters or fewer. This name is ${length}.`;
  }
  return "Enter a client name. The projects are created under it.";
}

export const mayNeedName = needsClient;

/** The result's lines: what was created and what was kept, one line each. */
export interface ResultLine {
  label: string;
  text: string;
}

export interface ResultCounts {
  statuses: number;
  projects: number;
  fields: number;
  tasks: number;
}

/** The names the apply touched, in the template's order, split by kept or created. */
export interface ResultNames {
  statuses: string[];
  projects: string[];
  fields: string[];
  tasks: string[];
}

export const WORD: Record<keyof ResultNames, [string, string]> = {
  statuses: ["Status", "Statuses"],
  projects: ["Project", "Projects"],
  fields: ["Field", "Fields"],
  tasks: ["Starter task", "Starter tasks"],
};

export function resultLines(names: ResultNames): ResultLine[] {
  return (Object.keys(WORD) as (keyof ResultNames)[]).flatMap((kind) => {
    const list = names[kind];
    if (list.length === 0) return [];
    return [{ label: WORD[kind][list.length === 1 ? 0 : 1], text: list.join(", ") }];
  });
}

/** "Mon 7 Dec" is the app's day style; the notice says "Fri 18 Dec". */
export function noticeWords(
  templateName: string,
  fieldCount: number,
  workspaceName: string,
  dayText: string,
): { heading: string; text: string } {
  return {
    heading: "Advanced mode was turned on.",
    text: `The ${templateName} template includes ${plural(fieldCount, "custom field")}, so ${workspaceName} switched to Advanced on ${dayText}. Nothing else changed.`,
  };
}

/** The in-app notification (mockup 16, right frame). */
export const NOTIFICATION_HEADING = "Advanced mode was turned on";
export const notificationText = (templateName: string) =>
  `The ${templateName} template includes custom fields. You can switch back to Simple in Settings, Workspace mode; your data is kept.`;

/** The once-only key of a template notification: the template and the notice. */
export const templateModeKey = (templateId: string, noticeStamp: string) =>
  `template-mode:${templateId}:${noticeStamp}`;

/** The template a notification key names. */
export const templateOfKey = (dedupeKey: string): string | null =>
  /^template-mode:([a-z0-9-]+):[^:]+$/.exec(dedupeKey)?.[1] ?? null;

/** Whether the Workspace mode page shows the notice: only while Advanced is on. */
export const showsModeNotice = (advanced: boolean, hasNotice: boolean) =>
  advanced && hasNotice;
