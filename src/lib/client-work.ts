// Shared by the client and project forms and the server.
import { checkName, type NameCheck } from "./sign-up";

export { NAME_MAX_LENGTH } from "./sign-up";

// Names that look the same must not count as two: one Unicode form (NFC), single
// spaces, and without invisible spacing or text-direction characters. Joiners
// stay, because emoji need them.
export const composed = (value: unknown) =>
  typeof value === "string"
    ? value
        .normalize("NFC")
        .replace(/[​‪-‮⁦-⁩]/g, "")
        .replace(/[\p{Zs}\t⠀]+/gu, " ")
    : value;

export const checkClientName = (value: unknown): NameCheck =>
  checkName(composed(value), "Enter the client's name.");

export const checkProjectName = (value: unknown): NameCheck =>
  checkName(composed(value), "Enter the project's name.");

/** "A", "A and B", "A, B and C". */
export function listNames(names: string[]): string {
  if (names.length < 2) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

// ---- Two people editing one client (S105) ----

/** What someone else changed on a client while its dialog was open. */
export interface ClientChanges {
  /** The new name; null if it is the same. */
  name: string | null;
  added: { id: string; name: string }[];
  removed: { id: string; name: string }[];
}

/** The stored Managers, with the ones I ticked and without those I unticked. */
export function mergeManagers(
  opened: string[],
  mine: string[],
  stored: string[],
): string[] {
  const kept = stored.filter((id) => mine.includes(id) || !opened.includes(id));
  const ticked = mine.filter((id) => !opened.includes(id));
  return [...new Set([...kept, ...ticked])];
}

/** What the dialog says after "This client was changed while you were editing." */
export function changesText(
  { name, added, removed }: ClientChanges,
  /** Whether the person had changed anything themselves. */
  own: boolean,
): string {
  const said = (people: { name: string }[], what: string) =>
    `${listNames(people.map((person) => person.name))} ${people.length === 1 ? "was" : "were"} ${what}`;
  const as = (count: number) => (count === 1 ? " as a Manager." : " as Managers.");
  const parts = [
    name !== null && `The name is now ${name}.`,
    added.length > 0 && said(added, `added${as(added.length)}`),
    removed.length > 0 &&
      said(removed, `removed${added.length > 0 ? "." : as(removed.length)}`),
    own && "Your own changes are kept.",
    `Check ${added.length + removed.length > 0 ? "the list" : own ? "them" : "the name"}, then save again.`,
  ];
  return parts.filter(Boolean).join(" ");
}
