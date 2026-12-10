// Typed text turned into task fields (S28). Rules only: no AI. Pure: the clock
// and the clients the person may see come in as arguments, so nothing here can
// match a client they cannot access.
import { composed } from "./client-work";
import type { TaskPriority } from "./task";

export interface QuickAddContext {
  /** The calendar day "today" is, as midnight UTC of that day. */
  today: Date;
  /** Only the clients this person may create tasks for. */
  clients: readonly { id: string; name: string }[];
}

export type QuickAddField = "client" | "due" | "priority";

export interface QuickAddResult {
  /** What is left once the recognised words are taken out. May be empty. */
  title: string;
  clientId: string;
  /** YYYY-MM-DD, or "". */
  dueDate: string;
  priority: TaskPriority | "";
  /** A field that could mean more than one thing is blank and listed here. Its
   * words stay in the title, so nothing the person typed is lost. */
  ambiguous: QuickAddField[];
}

const DAY_MS = 86_400_000;

const WEEKDAYS: Record<string, number> = {
  sun: 0, sunday: 0,
  mon: 1, monday: 1,
  tue: 2, tues: 2, tuesday: 2,
  wed: 3, wednesday: 3,
  thu: 4, thur: 4, thurs: 4, thursday: 4,
  fri: 5, friday: 5,
  sat: 6, saturday: 6,
};

const MONTHS = [
  "jan", "feb", "mar", "apr", "may", "jun",
  "jul", "aug", "sep", "oct", "nov", "dec",
];

const PRIORITY_WORDS: Record<string, TaskPriority> = {
  low: "LOW",
  medium: "MEDIUM",
  med: "MEDIUM",
  high: "HIGH",
  urgent: "URGENT",
};

/** Lower case, without the punctuation people type around a word. */
const plain = (word: string) =>
  word.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");

const iso = (date: Date) => date.toISOString().slice(0, 10);

/** A real calendar day, or null (31 February is not one). */
function calendarDay(year: number, month: number, day: number): Date | null {
  const date = new Date(Date.UTC(year, month, day));
  return date.getUTCFullYear() === year &&
    date.getUTCMonth() === month &&
    date.getUTCDate() === day
    ? date
    : null;
}

/** The next time this weekday comes round: never today itself. */
function nextWeekday(today: Date, weekday: number): Date {
  const ahead = ((weekday - today.getUTCDay() + 6) % 7) + 1;
  return new Date(today.getTime() + ahead * DAY_MS);
}

/** "15 dec" or "dec 15": the next such day, today included. */
function nextMonthDay(today: Date, month: number, day: number): Date | null {
  const year = today.getUTCFullYear();
  for (const candidate of [year, year + 1]) {
    const date = calendarDay(candidate, month, day);
    if (date && date.getTime() >= today.getTime()) return date;
  }
  return null;
}

interface Found<Value> {
  value: Value;
  /** Indexes of the words it was read from. */
  at: number[];
}

/** A date starting at word `i`, with the words it used. */
function dateAt(words: string[], i: number, today: Date): Found<Date> | null {
  const word = plain(words[i]);
  const after = plain(words[i + 1] ?? "");
  if (word === "today") return { value: today, at: [i] };
  if (word === "tomorrow" || word === "tmrw") {
    return { value: new Date(today.getTime() + DAY_MS), at: [i] };
  }
  if (word === "next" && after in WEEKDAYS) {
    return { value: nextWeekday(today, WEEKDAYS[after]), at: [i, i + 1] };
  }
  if (word in WEEKDAYS) {
    return { value: nextWeekday(today, WEEKDAYS[word]), at: [i] };
  }
  const isoDay = /^(\d{4})-(\d{2})-(\d{2})$/.exec(word);
  if (isoDay) {
    const date = calendarDay(+isoDay[1], +isoDay[2] - 1, +isoDay[3]);
    return date ? { value: date, at: [i] } : null;
  }
  // "15 dec" and "15th dec"
  const dayFirst = /^(\d{1,2})(?:st|nd|rd|th)?$/.exec(word);
  if (dayFirst && MONTHS.includes(after.slice(0, 3)) && /^[a-z]+$/.test(after)) {
    const date = nextMonthDay(
      today,
      MONTHS.indexOf(after.slice(0, 3)),
      +dayFirst[1],
    );
    return date ? { value: date, at: [i, i + 1] } : null;
  }
  // "dec 15"
  if (MONTHS.includes(word.slice(0, 3)) && /^[a-z]+$/.test(word)) {
    const dayAfter = /^(\d{1,2})(?:st|nd|rd|th)?$/.exec(after);
    if (dayAfter) {
      const date = nextMonthDay(
        today,
        MONTHS.indexOf(word.slice(0, 3)),
        +dayAfter[1],
      );
      return date ? { value: date, at: [i, i + 1] } : null;
    }
  }
  return null;
}

/** The words of a client's name, in the form they are compared in. */
const nameWords = (name: string) =>
  String(composed(name)).split(/\s+/).map(plain).filter(Boolean);

export function parseQuickAdd(
  text: string,
  { today, clients }: QuickAddContext,
): QuickAddResult {
  const words = String(composed(text)).split(/\s+/).filter(Boolean);
  const used = new Set<number>();
  const ambiguous: QuickAddField[] = [];

  // Dates: more than one different day is ambiguous.
  const dates: Found<Date>[] = [];
  for (let i = 0; i < words.length; i++) {
    const found = dateAt(words, i, today);
    if (found) {
      dates.push(found);
      i = Math.max(...found.at);
    }
  }
  let dueDate = "";
  if (new Set(dates.map((d) => iso(d.value))).size > 1) {
    ambiguous.push("due");
  } else if (dates.length > 0) {
    dueDate = iso(dates[0].value);
    for (const found of dates) found.at.forEach((i) => used.add(i));
  }

  // Priority: the same rule.
  const priorities = words.flatMap((word, i) =>
    plain(word) in PRIORITY_WORDS && !used.has(i)
      ? [{ value: PRIORITY_WORDS[plain(word)], at: [i] }]
      : [],
  );
  let priority: TaskPriority | "" = "";
  if (new Set(priorities.map((p) => p.value)).size > 1) {
    ambiguous.push("priority");
  } else if (priorities.length > 0) {
    priority = priorities[0].value;
    for (const found of priorities) found.at.forEach((i) => used.add(i));
  }

  // Client: its name (or the start of it) leading or trailing what is left.
  const left = words.flatMap((word, i) => (used.has(i) ? [] : [i]));
  const plainLeft = left.map((i) => plain(words[i]));
  const matches: { id: string; length: number; at: number[] }[] = [];
  for (const client of clients) {
    const name = nameWords(client.name);
    let best = 0;
    let at: number[] = [];
    for (let length = Math.min(name.length, left.length); length >= 1; length--) {
      const prefix = name.slice(0, length);
      const leading = prefix.every((w, k) => plainLeft[k] === w);
      const trailing = prefix.every(
        (w, k) => plainLeft[left.length - length + k] === w,
      );
      if (leading || trailing) {
        best = length;
        at = leading
          ? left.slice(0, length)
          : left.slice(left.length - length);
        break;
      }
    }
    if (best > 0) matches.push({ id: client.id, length: best, at });
  }
  const longest = Math.max(0, ...matches.map((m) => m.length));
  const chosen = matches.filter((m) => m.length === longest);
  let clientId = "";
  if (new Set(chosen.map((m) => m.id)).size > 1) {
    ambiguous.push("client");
  } else if (chosen.length > 0) {
    clientId = chosen[0].id;
    chosen[0].at.forEach((i) => used.add(i));
  }

  return {
    title: words.filter((_, i) => !used.has(i)).join(" "),
    clientId,
    dueDate,
    priority,
    ambiguous,
  };
}
