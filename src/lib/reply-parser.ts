/**
 * Rules-based reply parser (S84). No AI: a short reply is read against a small
 * phrase table, and anything that does not match the whole of the new text is
 * "unclear" so a person decides. Pure, so email (S85) and WhatsApp (S88) share it.
 *
 * It has no intent that closes, deletes or reassigns a task: "completion" means
 * "reported done", which a person still confirms (S86).
 */

export type ReplyIntent =
  | { kind: "completion" }
  | { kind: "extend"; days: number }
  | { kind: "unclear" };

/** Longest extension a reply may ask for; more is left for a person. */
export const MAX_EXTEND_DAYS = 90;

const UNCLEAR: ReplyIntent = { kind: "unclear" };

const NUMBER_WORDS: Record<string, number> = {
  a: 1,
  an: 1,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  twelve: 12,
  fourteen: 14,
};

/** Lines that start the quoted history or a signature; everything after is dropped. */
const CUT_LINE = [
  /^-{2,}\s*(original message|forwarded message|reply above)/i,
  /^_{5,}$/,
  /^-- ?$/,
  /^on .{3,200}wrote:?$/i,
  /^wrote:$/i,
  /^(from|sent|to|subject|date):\s/i,
  /^sent from my /i,
  /^get outlook for /i,
  /^(best|kind|warm)?\s*(regards|wishes)\b/i,
  /^(cheers|thanks|thank you|thx|sincerely)[,.!]?$/i,
];

/** The new text of a reply as lines (blank ones kept in the middle), for a comment. */
export function newLines(raw: string): string[] {
  const kept: string[] = [];
  for (const line of raw.replace(/\r\n?/g, "\n").split("\n")) {
    const trimmed = line.trim();
    if (trimmed.startsWith(">")) continue;
    if (trimmed !== "" && CUT_LINE.some((rule) => rule.test(trimmed))) {
      // A bare thanks line ends the message, but a "thanks" before the answer
      // (nothing kept yet) is only a greeting.
      if (kept.length === 0 && /^(cheers|thanks|thank you|thx)/i.test(trimmed)) continue;
      break;
    }
    kept.push(trimmed);
  }
  return kept;
}

/** The new text of a reply: first lines up to quoted history or a signature. */
export function newText(raw: string): string {
  return newLines(raw).join(" ").replace(/\s+/g, " ").trim();
}

function normalise(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[^a-z0-9' ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const GREETING = /^(hi|hello|hey|dear)( (team|all|there|everyone|[a-z]+))?\s+/;
const CLOSING = /\s+(thanks|thank you|thx|many thanks|cheers|please|pls)$/;

function stripFrame(text: string): string {
  let out = text;
  // A greeting only counts when something follows it, so "hi" alone stays unclear.
  const greeted = out.replace(GREETING, "");
  if (greeted !== out && greeted !== "") out = greeted;
  for (let i = 0; i < 3; i++) {
    const next = out.replace(CLOSING, "");
    if (next === out) break;
    out = next;
  }
  return out.replace(/^(thanks|thank you|ok|okay|yes|yep) /, "").trim();
}

const DONE_WORD = "(done|completed|complete|finished|finalised|finalized)";
/** Whole-message completion phrases (after greeting and closing are removed). */
const COMPLETION = new RegExp(
  `^(?:(?:it|this|that|the task|task|work|all)(?: is| was| has been| 's|'s)? |(?:i|we)(?: have|'ve| had)? |(?:it|this|that)'s |all )?(?:been |now |all )?${DONE_WORD}(?: (?:now|already|today|and dusted))?$`,
);

const AMOUNT = "(\\d{1,3}|a|an|one|two|three|four|five|six|seven|eight|nine|ten|twelve|fourteen)";
const UNIT = "(days?|weeks?)";
const EXTEND = [
  // "need 2 more days", "i need two more days", "need another 3 days"
  new RegExp(`^(?:i |we )?(?:will |would )?(?:need|require|want|ask for)s? (?:an? )?(?:${AMOUNT} )?(?:more|extra|additional|another) ${UNIT}$`),
  new RegExp(`^(?:i |we )?(?:need|require|want|ask for)s? ${AMOUNT} ${UNIT} (?:more|extra)$`),
  // "2 more days", "another 2 days", "extra day"
  new RegExp(`^(?:${AMOUNT} )?(?:more|extra|additional|another) ${UNIT}$`),
  new RegExp(`^${AMOUNT} ${UNIT} (?:more|extra|extension)$`),
  // "extend by 2 days", "please extend 2 days", "extension of 2 days"
  new RegExp(`^(?:can (?:you|we) )?(?:please )?extend(?: (?:it|the deadline|the due date|the task))?(?: by| for)? ${AMOUNT} ${UNIT}$`),
  new RegExp(`^(?:an? )?extension (?:of|for) ${AMOUNT} ${UNIT}$`),
];

function amount(token: string): number | null {
  if (/^\d+$/.test(token)) return Number(token);
  return NUMBER_WORDS[token] ?? null;
}

function extendDays(text: string): number | null {
  for (const rule of EXTEND) {
    const match = rule.exec(text);
    if (!match) continue;
    // The groups are the amount tokens and then the unit (the last group).
    const groups = match.slice(1).filter((g): g is string => g !== undefined);
    const unit = groups[groups.length - 1];
    const counts = groups.slice(0, -1).filter((g) => amount(g) !== null);
    // "more"/"extra"/"another" alone ("another day") means one unit.
    const distinct = new Set(counts.map((c) => amount(c)));
    if (distinct.size > 1) return null; // two different numbers: unclear
    const n = distinct.size === 1 ? [...distinct][0]! : 1;
    const days = unit.startsWith("week") ? n * 7 : n;
    return days >= 1 && days <= MAX_EXTEND_DAYS ? days : null;
  }
  return null;
}

/** Reads one reply. Quoted history and signatures are ignored; doubt is "unclear". */
export function parseReply(raw: string): ReplyIntent {
  const fresh = newText(raw);
  if (fresh === "" || fresh.length > 300) return UNCLEAR;
  const text = stripFrame(normalise(fresh));
  if (text === "") return UNCLEAR;

  // Both ideas in one message (or a sentence that merely mentions one) is not
  // a clear instruction. Completion is checked against the whole text only.
  const completion = COMPLETION.test(text);
  const days = extendDays(text);
  if (completion && days !== null) return UNCLEAR;
  if (completion) return { kind: "completion" };
  if (days !== null) return { kind: "extend", days };
  return UNCLEAR;
}
