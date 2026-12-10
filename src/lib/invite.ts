// Shared by the People screen and the server, so both agree on what is offered.
import { emailError } from "./email-address";

/** Admin is given by changing an existing person's role, never by invitation. */
export const INVITE_ROLES = ["MANAGER", "MEMBER", "GUEST"] as const;
export type InviteRole = (typeof INVITE_ROLES)[number];

/** Client users are managed separately (S30). */
export const TEAM_ROLES = ["ADMIN", ...INVITE_ROLES] as const;
export type TeamRole = (typeof TEAM_ROLES)[number];

export const isInviteRole = (value: unknown): value is InviteRole =>
  INVITE_ROLES.includes(value as InviteRole);
export const isTeamRole = (value: unknown): value is TeamRole =>
  TEAM_ROLES.includes(value as TeamRole);

export const INVITE_LIFETIME_DAYS = 7;

/** The message to show for an unusable address, or null when it is usable. */
export function inviteEmailError(value: string): string | null {
  if (value.trim() === "") return "Enter an email address.";
  return emailError(value)
    ? "Enter a full email address, like name@company.com."
    : null;
}

/** "a Member", "an Admin". */
export const withArticle = (label: string) =>
  `${/^[AEIOU]/.test(label) ? "an" : "a"} ${label}`;
