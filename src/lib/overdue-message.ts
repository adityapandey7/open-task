// What the two overdue alerts say by email and WhatsApp (E07 S62 mockup). Pure.
// The first goes to the task's owner, the second to the client's Manager (or the
// Admins). Staff messages carry no private link: they name the task and send the
// person to sign in. They are not a setting, so unlike the instant messages they
// carry no "change what you get" address.
import { firstName, oneLine } from "./approval-message";
import { joinNames } from "./approval-reminder";
import { fullWeekdayDay, weekdayDay } from "./dates";
import { ESCALATION_DAYS, managerDay } from "./escalation";
import { instantSubject, shorten, SUBJECT_TITLE_MAX, WHATSAPP_TITLE_MAX } from "./instant-message";
import { daysBetween } from "./work-day";

export type OverdueTemplate = "overdue_owner" | "overdue_manager";

export interface OverdueMessage {
  email: { subject: string; body: string };
  whatsapp: { template: OverdueTemplate; params: Record<string, string> };
}

/** Who is told at the second stage, for the owner's last paragraph. */
export interface NextAudience {
  names: string[];
  /** No Manager is assigned (or the owner is the only one): the Admins are told. */
  toAdmin: boolean;
}

export interface OverdueFacts {
  recipientName: string | null;
  /** "T-233" */
  key: string;
  title: string;
  /** The client company; null for work with no client. */
  client: string | null;
  statusName: string;
  due: Date;
  /** The workspace-local day the alert is made (midnight UTC form). */
  today: Date;
  taskUrl: string;
}

const NO_REPLY = "Replies to this email are not read.";
const SIGN_IN = "You must sign in to open the task. This email has no approval link in it.";

const hello = (name: string | null) => {
  const first = firstName(name);
  return first ? `Hello ${first},` : "Hello,";
};
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;
const clientLabel = (client: string | null) => (client ? oneLine(client) : "Internal");
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** "1 day ago", "3 days ago" */
const daysAgo = (due: Date, today: Date) =>
  `${plural(Math.max(1, daysBetween(due, today)), "day")} ago`;

function taskRows(facts: OverdueFacts): [string, string][] {
  return [
    ["Task", `${facts.key} ${oneLine(facts.title)}`],
    ...(facts.client ? ([["Client", clientLabel(facts.client)]] as [string, string][]) : []),
  ];
}

const lines = (rows: [string, string][]) => rows.map(([label, value]) => `${label}: ${value}`);

/** Who is told next, and when: the last paragraph of the owner's email. */
function nextSentence(facts: OverdueFacts, next: NextAudience | null): string {
  if (!next || next.names.length === 0) return "";
  const who = next.toAdmin
    ? next.names.length === 1
      ? `${joinNames(next.names)}, the Admin`
      : `${joinNames(next.names)}, the Admins`
    : `${joinNames(next.names)}, the ${next.names.length === 1 ? "Manager" : "Managers"} for ${clientLabel(facts.client)}`;
  const on = managerDay(facts.due);
  return on.getTime() > facts.today.getTime()
    ? ` If it is still overdue on ${weekdayDay(on)}, ${who}, will be told.`
    : ` ${capital(who)}, will be told as well.`;
}

/** The first alert: to the task's owner, once, the first morning it is overdue. */
export function ownerOverdueMessage(
  facts: OverdueFacts,
  next: NextAudience | null,
): OverdueMessage {
  const body = [
    hello(facts.recipientName),
    "",
    `${facts.key} was due on ${fullWeekdayDay(facts.due)} and is not done yet.`,
    "",
    ...lines([
      ...taskRows(facts),
      ["Due", `${fullWeekdayDay(facts.due)} (${daysAgo(facts.due, facts.today)})`],
      ["Status", oneLine(facts.statusName)],
      ["Owner", "You"],
    ]),
    "",
    "Finish it, or change the due date if the plan has changed. Once it is done or has a new due date, no more alerts are sent for it.",
    "",
    "Open the task:",
    facts.taskUrl,
    "",
    SIGN_IN,
    "",
    `You get this because you own ${facts.key}. This is the only alert you will get for this due date.${nextSentence(facts, next)} ${NO_REPLY}`,
  ].join("\n");
  return {
    email: {
      subject: instantSubject(facts.key, `Overdue: ${shorten(facts.title, SUBJECT_TITLE_MAX)}`),
      body,
    },
    whatsapp: {
      template: "overdue_owner",
      params: {
        name: firstName(facts.recipientName) ?? "there",
        key: facts.key,
        title: shorten(facts.title, WHATSAPP_TITLE_MAX),
        client: clientLabel(facts.client),
        due: weekdayDay(facts.due),
        link: facts.taskUrl,
      },
    },
  };
}

export interface ManagerOverdueFacts extends OverdueFacts {
  /** The owner's name; null when nobody (active) is assigned. */
  ownerName: string | null;
  /** The workspace-local day the owner was alerted (midnight UTC form), if they were. */
  ownerAlertedOn: Date | null;
  /** The client has no active Manager, so the Admins are told. */
  toAdmin: boolean;
}

/** The second alert: to the client's Manager (or the Admins), once. */
export function managerOverdueMessage(facts: ManagerOverdueFacts): OverdueMessage {
  const days = Math.max(ESCALATION_DAYS, daysBetween(facts.due, facts.today));
  const owner = facts.ownerName ? oneLine(facts.ownerName) : null;
  const lead = owner
    ? `${facts.key} for ${clientLabel(facts.client)} has been overdue for ${plural(days, "day")}. ${owner} owns it${facts.ownerAlertedOn ? ` and was alerted on ${weekdayDay(facts.ownerAlertedOn)}` : ""}.`
    : `${facts.key} for ${clientLabel(facts.client)} has been overdue for ${plural(days, "day")}. Nobody is assigned to it.`;
  const why = facts.toAdmin
    ? facts.client
      ? `You get this because no Manager is assigned to ${clientLabel(facts.client)}, so every Admin is told instead. Assign a Manager on the client page to send these to them.`
      : "You get this because the task has no client, so every Admin is told."
    : `You get this because you are the Manager assigned to ${clientLabel(facts.client)}.`;
  const body = [
    hello(facts.recipientName),
    "",
    lead,
    "",
    ...lines([
      ...(facts.client ? ([["Client", clientLabel(facts.client)]] as [string, string][]) : []),
      ["Task", `${facts.key} ${oneLine(facts.title)}`],
      ["Owner", owner ?? "Nobody is assigned"],
      ["Due", `${fullWeekdayDay(facts.due)} (${plural(days, "day")} overdue)`],
      ["Status", oneLine(facts.statusName)],
      [
        "Owner alerted",
        owner
          ? facts.ownerAlertedOn
            ? fullWeekdayDay(facts.ownerAlertedOn)
            : "Not alerted"
          : "Not applicable",
      ],
    ]),
    "",
    "Open the task:",
    facts.taskUrl,
    "",
    SIGN_IN,
    "",
    `${why} This is the only escalation for this due date; no more are planned, so follow up with the owner if it is urgent. ${NO_REPLY}`,
  ].join("\n");
  return {
    email: {
      subject: instantSubject(
        facts.key,
        `Still overdue after ${plural(days, "day")}: ${shorten(facts.title, SUBJECT_TITLE_MAX)}`,
      ),
      body,
    },
    whatsapp: {
      template: "overdue_manager",
      params: {
        name: firstName(facts.recipientName) ?? "there",
        key: facts.key,
        title: shorten(facts.title, WHATSAPP_TITLE_MAX),
        client: clientLabel(facts.client),
        owner: owner ? `owned by ${owner}` : "which nobody owns",
        days: String(days),
        link: facts.taskUrl,
      },
    },
  };
}
