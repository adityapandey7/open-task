// Takes one person out of the text of a message that was sent to somebody else
// (E11 S141). Pure. The rest of the message stays, so that one still waiting to
// be sent makes sense to whoever gets it.
import { oneLine } from "./approval-message";
import { ERASED_NAME, REDACTED_TEXT } from "./data-requests";

export interface Named {
  name: string | null;
  email: string;
  phone: string | null;
  /** Names and addresses they had before (S142): older messages still say those. */
  former?: { names: string[]; emails: string[] };
}

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");

/** Not part of a longer word, address or host name. */
const whole = (text: string) =>
  new RegExp(
    `(?<![\\p{L}\\p{M}\\p{N}@._-])${escaped(text)}(?![\\p{L}\\p{M}\\p{N}@_-]|\\.[\\p{L}\\p{N}])`,
    "gu",
  );

/**
 * How messages word this person: as their name, email or phone, on one line. The
 * longest first, so that "Neha Iyer" does not take half of "Neha Iyer Rao".
 */
export const wordsFor = ({ name, email, phone, former }: Named): string[] =>
  [...new Set([email, name, phone, ...(former?.emails ?? []), ...(former?.names ?? [])]
    .map((word) => oneLine(word ?? "")))]
    .filter((word) => word !== "")
    .sort((a, b) => b.length - a.length);

/**
 * The text with this person's name, email and phone replaced, and without what
 * they wrote: an email quotes a comment or a note as one line in quotation marks,
 * with its author at the start of the next line (instant-message.ts).
 */
export function withoutPerson(text: string, person: Named): string {
  const words = wordsFor(person);
  const lines = text.split("\n");
  const kept = lines.map((line, index) => {
    const author = lines[index + 1] ?? "";
    return /^".*"$/.test(line) && words.some((word) => author.startsWith(`  ${word}, `))
      ? `"${REDACTED_TEXT}"`
      : line;
  });
  return words.reduce((left, word) => left.replace(whole(word), () => ERASED_NAME), kept.join("\n"));
}
