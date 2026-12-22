// What the three instant events say by email and WhatsApp (E07 S60 mockup).
// Pure. A message is built from a short list of facts the recipient can already
// see in the app; nothing else is passed in, so nothing else can reach a
// message. Staff messages carry no private link: they name the task and send the
// person to sign in. WhatsApp never carries comment or note text (a template
// cannot hold free text, and the number is a personal phone); email quotes up to
// 200 characters of it.
import { firstName, oneLine } from "./approval-message";
import { askedOn } from "./approval-reminder";
import { fullWeekdayDay, momentWithZone, weekdayDay } from "./dates";

/** The subject carries the title cut at this length, at a word break. */
export const SUBJECT_TITLE_MAX = 70;
/** The WhatsApp message carries the title cut at this length, at a word break. */
export const WHATSAPP_TITLE_MAX = 60;
/** A comment or note is quoted in email up to this many characters. */
export const QUOTE_MAX = 200;

const ELLIPSIS = "…";

/**
 * One line of at most `max` characters (the ellipsis counts). A longer text is
 * cut at the last word break that fits, or in the middle of a long word if it
 * has none.
 */
export function shorten(text: string, max: number): string {
  const flat = oneLine(text);
  const letters = Array.from(flat);
  if (letters.length <= max) return flat;
  const room = letters.slice(0, max - 1).join("");
  // A cut that falls exactly before a space already sits at a word break.
  const lastSpace = room.lastIndexOf(" ");
  const atBreak = letters[max - 1] === " " || lastSpace <= 0 ? room : room.slice(0, lastSpace);
  return `${atBreak.trimEnd()}${ELLIPSIS}`;
}

/** A comment or note as quoted in an email: one line, the first 200 characters. */
export function quoteOf(text: string): string {
  const letters = Array.from(oneLine(text));
  if (letters.length <= QUOTE_MAX) return letters.join("");
  return `${letters.slice(0, QUOTE_MAX).join("").trimEnd()}${ELLIPSIS}`;
}

/** The subject of every task email: the key first, so that search by key works. */
export const instantSubject = (key: string, rest: string) => `[#${key}] ${rest}`;

export interface InstantFacts {
  /** The recipient's name, if they have one. */
  recipientName: string | null;
  /** "T-245" */
  key: string;
  title: string;
  /** The client company; null for work with no client. */
  client: string | null;
  /** The task's own address: the person signs in to open it. */
  taskUrl: string;
  /** My profile, Notifications: where the person changes what they get. */
  settingsUrl: string;
}

export interface InstantMessage {
  email: { subject: string; body: string };
  whatsapp: { template: InstantTemplate; params: Record<string, string> };
}

export type InstantTemplate = "task_assigned" | "task_mentioned" | "approval_decided";

const NO_REPLY = "Replies to this email are not read.";
const SIGN_IN = "You must sign in to open the task. This email has no approval link in it.";

const hello = (name: string | null) => {
  const first = firstName(name);
  return first ? `Hello ${first},` : "Hello,";
};

function emailLines(parts: {
  recipientName: string | null;
  lead: string;
  quote?: { text: string; by: string };
  rows: [label: string, value: string][];
  action: string;
  taskUrl: string;
  why: string;
  settingsUrl: string;
  extra?: string;
}): string {
  return [
    hello(parts.recipientName),
    "",
    parts.lead,
    ...(parts.quote
      ? ["", `"${parts.quote.text}"`, `  ${parts.quote.by}`]
      : []),
    "",
    ...parts.rows.map(([label, value]) => `${label}: ${value}`),
    "",
    `${parts.action}:`,
    parts.taskUrl,
    "",
    SIGN_IN,
    "",
    `${parts.why} Change what you get in My profile, Notifications: ${parts.settingsUrl}. ${NO_REPLY}${parts.extra ? ` ${parts.extra}` : ""}`,
  ].join("\n");
}

const clientLabel = (client: string | null) =>
  client ? oneLine(client) : "Internal";

/** "Task: T-245 Acme homepage review" (the full title, one line). */
const taskRow = (facts: InstantFacts): [string, string] => [
  "Task",
  `${facts.key} ${oneLine(facts.title)}`,
];

export interface AssignedFacts extends InstantFacts {
  actorName: string;
  /** The task's due date; null if it has none. */
  due: Date | null;
}

export function assignedMessage(facts: AssignedFacts): InstantMessage {
  const actor = oneLine(facts.actorName);
  return {
    email: {
      subject: instantSubject(
        facts.key,
        `${actor} assigned you: ${shorten(facts.title, SUBJECT_TITLE_MAX)}`,
      ),
      body: emailLines({
        recipientName: facts.recipientName,
        lead: `${actor} assigned you a task.`,
        rows: [
          taskRow(facts),
          ...(facts.client ? ([["Client", clientLabel(facts.client)]] as [string, string][]) : []),
          ["Due", facts.due ? fullWeekdayDay(facts.due) : "No due date"],
          ["Assigned by", actor],
        ],
        action: "Open the task",
        taskUrl: facts.taskUrl,
        why: `You get this because ${facts.key} was assigned to you and email is on for Assigned to me.`,
        settingsUrl: facts.settingsUrl,
      }),
    },
    whatsapp: {
      template: "task_assigned",
      params: {
        name: firstName(facts.recipientName) ?? "there",
        actor,
        key: facts.key,
        title: shorten(facts.title, WHATSAPP_TITLE_MAX),
        client: clientLabel(facts.client),
        due: facts.due ? `due ${weekdayDay(facts.due)}` : "no due date",
        link: facts.taskUrl,
      },
    },
  };
}

export interface MentionedFacts extends InstantFacts {
  actorName: string;
  /** The comment, as written. Only the email carries any of it. */
  comment: string;
  commentedAt: Date;
  due: Date | null;
}

export function mentionedMessage(facts: MentionedFacts): InstantMessage {
  const actor = oneLine(facts.actorName);
  return {
    email: {
      subject: instantSubject(
        facts.key,
        `${actor} mentioned you: ${shorten(facts.title, SUBJECT_TITLE_MAX)}`,
      ),
      body: emailLines({
        recipientName: facts.recipientName,
        lead: `${actor} mentioned you in a comment.`,
        quote: { text: quoteOf(facts.comment), by: `${actor}, ${askedOn(facts.commentedAt)}` },
        rows: [
          taskRow(facts),
          ...(facts.client ? ([["Client", clientLabel(facts.client)]] as [string, string][]) : []),
          ...(facts.due ? ([["Due", fullWeekdayDay(facts.due)]] as [string, string][]) : []),
        ],
        action: "Open the task and reply",
        taskUrl: facts.taskUrl,
        why: "You get this because you were mentioned and email is on for Mentioned.",
        settingsUrl: facts.settingsUrl,
        extra: `To answer ${actor}, reply on the task.`,
      }),
    },
    whatsapp: {
      template: "task_mentioned",
      params: {
        name: firstName(facts.recipientName) ?? "there",
        actor,
        key: facts.key,
        title: shorten(facts.title, WHATSAPP_TITLE_MAX),
        client: clientLabel(facts.client),
        link: facts.taskUrl,
      },
    },
  };
}

export type DecisionOutcome = "approved" | "changes";

/** The file name, or the host of a link: what the owner already sees. */
export function fileLabelOf(deliverable: {
  kind: "FILE" | "LINK";
  url: string | null;
  fileName: string | null;
}): string {
  if (deliverable.kind === "LINK" && deliverable.url) {
    try {
      return new URL(deliverable.url).host;
    } catch {
      return deliverable.url;
    }
  }
  return deliverable.fileName ?? "the file";
}

export interface DecidedFacts extends InstantFacts {
  /** Who decided: a client user, or a team member for them. */
  deciderName: string;
  /** True when the one who decided is a client user. */
  deciderIsClient: boolean;
  outcome: DecisionOutcome;
  /** The file the decision is about, and its version. */
  file: string;
  version: number;
  decidedAt: Date;
  /** What the client wrote when asking for changes. Only the email carries it. */
  note: string | null;
}

export function decidedMessage(facts: DecidedFacts): InstantMessage {
  const decider = oneLine(facts.deciderName);
  const company = oneLine(facts.client ?? "the client");
  const who = facts.deciderIsClient ? `${decider} (${company})` : `${decider} (for ${company})`;
  const approved = facts.outcome === "approved";
  const verb = approved ? "approved" : "asked for changes";
  const note = !approved && facts.note && oneLine(facts.note) !== "" ? facts.note : null;
  return {
    email: {
      subject: instantSubject(
        facts.key,
        `${who} ${verb}: ${shorten(facts.title, SUBJECT_TITLE_MAX)}`,
      ),
      body: emailLines({
        recipientName: facts.recipientName,
        lead: approved
          ? `${who} approved a file on a task you own.`
          : `${who} asked for changes on a task you own.`,
        quote: note ? { text: quoteOf(note), by: `${decider}, ${company}, ${askedOn(facts.decidedAt)}` } : undefined,
        rows: [
          taskRow(facts),
          ["Decision", approved ? "Approved" : "Asked for changes"],
          ["File", `${oneLine(facts.file)} (version ${facts.version})`],
          ["Decided", momentWithZone(facts.decidedAt)],
        ],
        action: "Open the task",
        taskUrl: facts.taskUrl,
        why: `You get this because you own ${facts.key} and email is on for Approval decision.`,
        settingsUrl: facts.settingsUrl,
      }),
    },
    whatsapp: {
      template: "approval_decided",
      params: {
        name: firstName(facts.recipientName) ?? "there",
        decider,
        company: facts.deciderIsClient ? company : `for ${company}`,
        outcome: verb,
        key: facts.key,
        title: shorten(facts.title, WHATSAPP_TITLE_MAX),
        link: facts.taskUrl,
      },
    },
  };
}
