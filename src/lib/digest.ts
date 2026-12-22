// What the daily digest says (E07 S61 mockup). Pure. The digest is built from
// lines the recipient already sees in My Work and nothing else, so nothing a
// person may not see can reach it. Email lists up to 10 lines per section and
// then "and N more"; WhatsApp is the three counts and a sign-in link, never a
// title. A day with nothing to report makes no message at all.
import { firstName, oneLine } from "./approval-message";
import { weekdayDay } from "./dates";
import { PRIORITY_LABELS, type TaskPriority } from "./task";

/** Where the summary's link and its entry in the bell lead: My Work. */
export const MY_WORK_PATH = "/home";

/** Lines shown per section; the heading still carries the true total. */
export const DIGEST_CAP = 10;

const NO_REPLY = "Replies to this email are not read and cannot change a task.";

export interface DueLine {
  key: string;
  title: string;
  /** Null for work with no client, and for a Guest, who is not shown clients. */
  client: string | null;
  priority: TaskPriority;
}

export interface OverdueLine {
  key: string;
  title: string;
  client: string | null;
  /** "Mon 7 Dec" */
  due: string;
  /** Whole days past due, at least 1. */
  daysLate: number;
}

export interface WaitingLine {
  key: string;
  title: string;
  client: string | null;
  owner: string;
}

export interface DigestFacts {
  recipientName: string | null;
  workspaceName: string;
  /** The workspace-local day the digest is for, as midnight UTC. */
  day: Date;
  due: DueLine[];
  overdue: OverdueLine[];
  waiting: WaitingLine[];
  myWorkUrl: string;
  settingsUrl: string;
}

export interface DigestMessage {
  counts: DigestCounts;
  email: { subject: string; body: string };
  whatsapp: { template: "daily_digest"; params: Record<string, string> };
}

const RANK: Record<TaskPriority, number> = { URGENT: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };
const byKey = (a: { key: string }, b: { key: string }) =>
  a.key.localeCompare(b.key, "en", { numeric: true });

/** Due today: most important first. */
export const sortDue = (lines: DueLine[]): DueLine[] =>
  [...lines].sort((a, b) => RANK[a.priority] - RANK[b.priority] || byKey(a, b));

/** Overdue: oldest first. */
export const sortOverdue = (lines: OverdueLine[]): OverdueLine[] =>
  [...lines].sort((a, b) => b.daysLate - a.daysLate || byKey(a, b));

/** Nothing to report: nothing is sent, and nothing is stored. */
export const isEmptyDigest = (facts: Pick<DigestFacts, "due" | "overdue" | "waiting">) =>
  facts.due.length + facts.overdue.length + facts.waiting.length === 0;

const where = (client: string | null, ...rest: string[]) =>
  [client ? oneLine(client) : null, ...rest].filter((part) => part !== null).join(" · ");

function section(
  heading: string,
  total: number,
  note: string,
  lines: { key: string; title: string; detail: string }[],
  moreLabel: string,
  myWorkUrl: string,
): string[] {
  const shown = lines.slice(0, DIGEST_CAP);
  const head = `${heading} (${total})${note ? ` ${note}` : ""}${total > shown.length ? `, showing ${shown.length}` : ""}`;
  const out = [head, "-".repeat(Math.min(head.length, 60))];
  for (const line of shown) {
    out.push(`${line.key} ${oneLine(line.title)}`, `  ${line.detail}`);
  }
  if (total > shown.length) {
    out.push(`and ${total - shown.length} more ${moreLabel}: ${myWorkUrl}`);
  }
  return out;
}

const count = (n: number, what: string) => `${n} ${what}`;

export interface DigestCounts {
  due: number;
  overdue: number;
  waiting: number;
}

/** "3 due today, 2 overdue": only what there is any of. */
export const countWords = (counts: DigestCounts): string =>
  [
    ...(counts.due > 0 ? [count(counts.due, "due today")] : []),
    ...(counts.overdue > 0 ? [count(counts.overdue, "overdue")] : []),
    ...(counts.waiting > 0 ? [count(counts.waiting, "waiting on you")] : []),
  ].join(", ");

/**
 * The key of the entry in the bell (S140). It carries what the entry says: the
 * day and the counts of that moment. No task is named in it.
 */
export const summaryKey = (day: Date, counts: DigestCounts) =>
  `daily-digest:${day.toISOString().slice(0, 10)}:${counts.due}:${counts.overdue}:${counts.waiting}`;

/** What such a key says, or null for any other key. */
export function summaryOfKey(
  dedupeKey: string,
): { day: Date; counts: DigestCounts } | null {
  const parts = /^daily-digest:(\d{4}-\d{2}-\d{2}):(\d+):(\d+):(\d+)$/.exec(dedupeKey);
  if (!parts) return null;
  const day = new Date(`${parts[1]}T00:00:00Z`);
  if (Number.isNaN(day.getTime())) return null;
  return {
    day,
    counts: {
      due: Number(parts[2]),
      overdue: Number(parts[3]),
      waiting: Number(parts[4]),
    },
  };
}

/** The digest of one person for one day, or null when there is nothing to report. */
export function digestMessage(facts: DigestFacts): DigestMessage | null {
  if (isEmptyDigest(facts)) return null;
  const due = sortDue(facts.due);
  const overdue = sortOverdue(facts.overdue);
  const waiting = facts.waiting;
  const counts = { due: due.length, overdue: overdue.length, waiting: waiting.length };
  const date = weekdayDay(facts.day);
  const first = firstName(facts.recipientName);

  const subject = `Your day on ${date}: ${countWords(counts)}`;

  const blocks: string[][] = [];
  if (counts.due > 0) {
    blocks.push(
      section(
        "Due today",
        counts.due,
        "",
        due.map((line) => ({
          key: line.key,
          title: line.title,
          detail: where(line.client, `${PRIORITY_LABELS[line.priority]} priority`),
        })),
        "due today",
        facts.myWorkUrl,
      ),
    );
  }
  if (counts.overdue > 0) {
    blocks.push(
      section(
        "Overdue",
        counts.overdue,
        "oldest first",
        overdue.map((line) => ({
          key: line.key,
          title: line.title,
          detail: where(
            line.client,
            `was due ${line.due}`,
            `${line.daysLate} ${line.daysLate === 1 ? "day" : "days"} late`,
          ),
        })),
        "overdue",
        facts.myWorkUrl,
      ),
    );
  }
  if (counts.waiting > 0) {
    blocks.push(
      section(
        "Waiting on you",
        counts.waiting,
        "Under review, for clients you manage",
        waiting.map((line) => ({
          key: line.key,
          title: line.title,
          detail: where(line.client, oneLine(line.owner), "under review"),
        })),
        "waiting on you",
        facts.myWorkUrl,
      ),
    );
  }

  const body = [
    first ? `Hello ${first},` : "Hello,",
    "",
    `Here is what needs you today at ${oneLine(facts.workspaceName)}.`,
    "",
    ...blocks.flatMap((block) => [...block, ""]),
    "Open My Work:",
    facts.myWorkUrl,
    "",
    "This is a summary, not a request. It is sent at 8:00 am India time every day, weekends too, and only when there is something to report. " +
      `Change or turn it off in My profile, Notifications: ${facts.settingsUrl}.`,
    "",
    `${NO_REPLY} To update a task, open it in Open Task.`,
  ].join("\n");

  return {
    counts,
    email: { subject, body },
    whatsapp: {
      template: "daily_digest",
      params: {
        name: first ?? "there",
        date,
        due: String(counts.due),
        overdue: String(counts.overdue),
        waiting: String(counts.waiting),
        link: facts.myWorkUrl,
      },
    },
  };
}
