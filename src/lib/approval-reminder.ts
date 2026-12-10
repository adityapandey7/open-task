// The one approval reminder and the alert to the account manager (S46): what
// they say, and how the History words them. Pure. A client message is built
// from a short list of facts the client may see; an alert carries no token and
// no phone number, because nothing of either is passed in.
import { firstName, oneLine } from "./approval-message";
import { weekdayDay } from "./dates";

/** A piece of a sentence; names and values are emphasised. */
export type Words = (string | { strong: string })[];

const two = (value: number) => String(value).padStart(2, "0");

/** "Wed 9 Dec 2026" */
export const askedOn = (date: Date) =>
  `${weekdayDay(date)} ${date.getUTCFullYear()}`;

/** "Fri 11 Dec 05:00 UTC" */
export const weekdayTime = (date: Date) =>
  `${weekdayDay(date)} ${two(date.getUTCHours())}:${two(date.getUTCMinutes())} UTC`;

/** "05:30 UTC" */
export const clockTime = (date: Date) =>
  `${two(date.getUTCHours())}:${two(date.getUTCMinutes())} UTC`;

/** "A", "A and B", "A, B and C". */
export function joinNames(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/** The same, as Words with each name emphasised. */
export function nameWords(names: readonly string[]): Words {
  const out: Words = [];
  names.forEach((name, index) => {
    if (index > 0) out.push(index === names.length - 1 ? " and " : ", ");
    out.push({ strong: name });
  });
  return out;
}

// ---- Messages ----

/** What the client's reminder may use. */
export interface ReminderFacts {
  agency: string;
  recipientName: string | null;
  company: string;
  /** "T-48" */
  taskKey: string;
  taskTitle: string;
  version: number;
  /** The file name, or the host of a link. */
  file: string;
  /** When the request was made. */
  askedAt: Date;
  /** When this person's new link stops working. */
  expiresAt: Date;
  url: string;
}

export function reminderEmail(facts: ReminderFacts): {
  subject: string;
  body: string;
} {
  const agency = oneLine(facts.agency);
  const title = oneLine(facts.taskTitle);
  const name = firstName(facts.recipientName);
  const who = oneLine(facts.recipientName ?? "") || "you";
  return {
    subject: `Reminder: version ${facts.version} of "${title}" is waiting for your approval`,
    body: [
      name ? `Hello ${name},` : "Hello,",
      "",
      `This is a reminder. On ${askedOn(facts.askedAt)} ${agency} asked you to approve a file, and we have not heard back yet.`,
      "",
      `Task: ${facts.taskKey} ${title}`,
      `File: ${oneLine(facts.file)} (version ${facts.version})`,
      `Asked on: ${askedOn(facts.askedAt)}`,
      "",
      "You can approve it, or ask for changes, in a minute. You do not need to sign in.",
      "",
      "Review and decide:",
      facts.url,
      "",
      `This link is only for you, ${who} of ${oneLine(facts.company)}. Anyone who has it can decide in your name, so please do not forward it. It works until ${askedOn(facts.expiresAt)}, or until the request is decided or withdrawn. This is the only reminder we will send.`,
      "",
      `${agency}, sent through Open Task.`,
    ].join("\n"),
  };
}

/** The parameters of the approved `approval_reminder` template. */
export function reminderWhatsApp(facts: ReminderFacts): Record<string, string> {
  return {
    agency: oneLine(facts.agency),
    name: firstName(facts.recipientName) ?? "there",
    task: oneLine(facts.taskTitle),
    version: String(facts.version),
    file: oneLine(facts.file),
    link: facts.url,
    expires: askedOn(facts.expiresAt),
  };
}

/** What the alert to an account manager may use. */
export interface AlertFacts {
  recipientName: string | null;
  company: string;
  taskKey: string;
  taskTitle: string;
  version: number;
  file: string;
  askedAt: Date;
  /** Who made the request; a name only. */
  requestedBy: string;
  remindedAt: Date;
  /** The client users the reminder went to, by name. */
  reminded: readonly string[];
  /** The task's own page: signing in is needed to open it. */
  taskUrl: string;
  /** No Manager is assigned, so the Admins are told instead. */
  toAdmin: boolean;
}

export function alertEmail(facts: AlertFacts): { subject: string; body: string } {
  const company = oneLine(facts.company);
  const name = firstName(facts.recipientName);
  return {
    subject: `No reply yet: ${company} has not decided ${facts.taskKey} (waiting 2 days)`,
    body: [
      name ? `Hello ${name},` : "Hello,",
      "",
      `${company} has not answered an approval request for 2 days. We sent the client a reminder today.`,
      "",
      `Client: ${company}`,
      `Task: ${facts.taskKey} ${oneLine(facts.taskTitle)}`,
      `Waiting on: Version ${facts.version}, ${oneLine(facts.file)}`,
      `Requested: ${askedOn(facts.askedAt)} by ${oneLine(facts.requestedBy)}`,
      `Reminder sent: ${askedOn(facts.remindedAt)} to ${joinNames(facts.reminded.map(oneLine))}`,
      "",
      "Open the task:",
      facts.taskUrl,
      "",
      facts.toAdmin
        ? "You must sign in to open the task. This email has no approval link in it."
        : "You must sign in to open the task. This email has no approval link in it, so it cannot be used to decide for the client.",
      "",
      facts.toAdmin
        ? `You get this because no Manager is assigned to ${company}, so every Admin is told instead. Assign a Manager on the client page to send these to them.`
        : `You get this because you are the Manager assigned to ${company}. No more reminders are planned; follow up with the client directly if the work is urgent.`,
    ].join("\n"),
  };
}

// ---- History ----

/** What a "reminder" History entry says happened; stored as JSON text. */
export type ReminderLog =
  /** Delivered: who by email and who on WhatsApp (membership ids). */
  | { k: "sent"; email: string[]; whatsapp: string[] }
  /** A client user whose access ended before the reminder. */
  | { k: "skipped"; id: string }
  /** Nobody was left to remind. */
  | { k: "none"; company: string }
  | {
      k: "failed";
      channel: "email" | "whatsapp";
      id: string;
      attempt: number;
      final: boolean;
    };

/** What a "reminder-alert" History entry says; stored as JSON text. */
export type AlertLog =
  | { k: "sent"; ids: string[]; company: string }
  | { k: "failed"; id: string; attempt: number; final: boolean };

export const REMINDER_FIELD = "reminder";
export const ALERT_FIELD = "reminder-alert";
export const isReminderField = (field: string) =>
  field === REMINDER_FIELD || field === ALERT_FIELD;

function parse<T extends { k: string }>(text: string | null): T | null {
  if (text === null) return null;
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === "object" && value !== null && "k" in value
      ? (value as T)
      : null;
  } catch {
    return null;
  }
}

const list = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((one) => typeof one === "string") : [];

/** Who a History entry may name: their name, and whether they are an Admin. */
export interface Namer {
  name: (membershipId: string) => string;
  isAdmin: (membershipId: string) => boolean;
}

const tries = (attempt: number, max: number) => `attempt ${attempt} of ${max}`;

/**
 * The sentence for one reminder or alert entry, without a person in front of it
 * (these are automatic). Null for a value this code does not know.
 */
export function describeReminder(
  field: string,
  value: string | null,
  who: Namer,
  maxAttempts: number,
): Words | null {
  if (field === REMINDER_FIELD) {
    const log = parse<ReminderLog>(value);
    if (!log) return null;
    if (log.k === "sent") {
      const email = list(log.email).map(who.name);
      const chat = list(log.whatsapp).map(who.name);
      const words: Words = [{ strong: "Reminder sent" }, " to "];
      if (email.length > 0) {
        words.push(...nameWords(email), " by email");
        if (chat.length > 0) words.push(", and to ", ...nameWords(chat), " on WhatsApp");
      } else {
        words.push(...nameWords(chat), " on WhatsApp");
      }
      return words;
    }
    if (log.k === "skipped") {
      return [
        "Reminder not sent to ",
        { strong: who.name(log.id) },
        ": their access was deactivated",
      ];
    }
    if (log.k === "none") {
      return [
        "Reminder not sent: ",
        { strong: "no active client user" },
        ` is left at ${oneLine(String(log.company))}`,
      ];
    }
    if (log.k === "failed") {
      const what = log.channel === "whatsapp" ? "WhatsApp message" : "email";
      return log.final
        ? [
            `Reminder ${what} to `,
            { strong: who.name(log.id) },
            ` could not be delivered after ${maxAttempts} attempts`,
          ]
        : [
            `Reminder ${what} to `,
            { strong: who.name(log.id) },
            ` could not be sent (${tries(Number(log.attempt), maxAttempts)}). Trying again.`,
          ];
    }
    return null;
  }
  if (field === ALERT_FIELD) {
    const log = parse<AlertLog>(value);
    if (!log) return null;
    if (log.k === "sent") {
      const ids = list(log.ids);
      const admins = ids.length > 0 && ids.every(who.isAdmin);
      const words: Words = [{ strong: "Account manager alerted" }, ": "];
      ids.forEach((id, index) => {
        if (index > 0) words.push(index === ids.length - 1 ? " and " : ", ");
        words.push({ strong: who.name(id) });
        if (admins) words.push(" (Admin)");
      });
      words.push(", by email");
      if (admins) {
        words.push(`. No Manager is assigned to ${oneLine(String(log.company))}.`);
      }
      return words;
    }
    if (log.k === "failed") {
      return log.final
        ? [
            { strong: "Account manager alert" },
            " to ",
            { strong: who.name(log.id) },
            ` could not be delivered after ${maxAttempts} attempts`,
          ]
        : [
            { strong: "Account manager alert" },
            " to ",
            { strong: who.name(log.id) },
            ` could not be sent (${tries(Number(log.attempt), maxAttempts)}). Trying again.`,
          ];
    }
  }
  return null;
}

/** Whether the entry reports a failure (shown in red, in words as well). */
export function isReminderFailure(field: string, value: string | null): boolean {
  return isReminderField(field) && parse<{ k: string }>(value)?.k === "failed";
}
