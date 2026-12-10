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
