// What a client is told when work needs their approval (S42), and when the
// reminder is due. Pure. The content is built from a short list of facts the
// client may see; nothing else can reach a message because nothing else is
// passed in. No phone number, no other client, no internal field.
import { APPROVAL_LINK_DAYS } from "./approval-link";

/** The one reminder goes out this long after the request (a constant, not a setting). */
export const APPROVAL_REMINDER_AFTER_HOURS = 48;
export const APPROVAL_REMINDER_AFTER_MS = APPROVAL_REMINDER_AFTER_HOURS * 60 * 60 * 1000;

/** The job kind S46 registers a handler for, and the key that makes it one per request. */
export const APPROVAL_REMINDER_JOB = "approval.reminder";
export const approvalReminderKey = (approvalId: string) =>
  `approval-reminder:${approvalId}`;

export const approvalReminderRunAt = (requestedAt: Date) =>
  new Date(requestedAt.getTime() + APPROVAL_REMINDER_AFTER_MS);

/** The facts a request message may use. */
export interface RequestFacts {
  /** The agency (the workspace name). */
  agency: string;
  /** The recipient's name, if they have one. */
  recipientName: string | null;
  /** The recipient's own company. */
  company: string;
  taskTitle: string;
  version: number;
  /** The personal link, with the token in its path. */
  url: string;
}

/** One line, so that a title cannot add a header or break the subject. */
export const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

/** "Anita Rao" -> "Anita"; nothing if there is no name. */
export function firstName(name: string | null): string | null {
  const first = oneLine(name ?? "").split(" ")[0];
  return first ? first : null;
}

export const LINK_NOTE = (agency: string) =>
  `This link works for ${APPROVAL_LINK_DAYS} days, until you decide, or until ${agency} withdraws the request. It is personal to you, so please do not forward it. Anyone who has it can decide as you.`;

export function approvalRequestEmail(facts: RequestFacts): {
  subject: string;
  body: string;
} {
  const agency = oneLine(facts.agency);
  const title = oneLine(facts.taskTitle);
  const name = firstName(facts.recipientName);
  return {
    subject: `${agency} needs your approval: ${title}`,
    body: [
      name ? `Hi ${name},` : "Hi,",
      "",
      `${agency} has shared "${title}" (version ${facts.version}) with you and needs your approval.`,
      "",
      "Review and decide:",
      facts.url,
      "",
      LINK_NOTE(agency),
      "",
      `You are receiving this because you are a client user for ${oneLine(facts.company)} at ${agency}. Questions? Reply to this email or contact your account manager.`,
    ].join("\n"),
  };
}

/** The parameters of the approved `approval_request` template. */
export function approvalRequestWhatsApp(
  facts: RequestFacts,
): Record<string, string> {
  return {
    agency: oneLine(facts.agency),
    name: firstName(facts.recipientName) ?? "there",
    task: oneLine(facts.taskTitle),
    version: String(facts.version),
    link: facts.url,
    days: String(APPROVAL_LINK_DAYS),
  };
}
