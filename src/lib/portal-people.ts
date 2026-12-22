// What the portal's People page says (S32 mockup). Pure: shared by the server
// and the page.
import { localWeekdayDay } from "./dates";
import { INVITE_LIFETIME_DAYS } from "./invite";

export const PEOPLE_PATH = "/portal/people";
export const PEOPLE_LINK = "Your team";

/** Shown for a colleague with no name on record: never their address. */
export const NAMELESS = "A colleague";

export interface Colleague {
  name: string;
  /** The viewer. */
  you: boolean;
  joinedAt: Date;
}

/** The viewer first, then by name (ignoring case), then by who joined first. */
export function orderColleagues<T extends Colleague>(people: T[]): T[] {
  return [...people].sort(
    (a, b) =>
      Number(b.you) - Number(a.you) ||
      a.name.localeCompare(b.name, "en", { sensitivity: "base" }) ||
      a.joinedAt.getTime() - b.joinedAt.getTime(),
  );
}

/** An instant's local day, "Mon 7 Dec"; throws for a date that cannot be read, rather than saying nonsense. */
function dayOf(date: Date): string {
  if (!(date instanceof Date) || !Number.isFinite(date.getTime())) {
    throw new RangeError("Not a date.");
  }
  return localWeekdayDay(date);
}

export const joinedLine = (joinedAt: Date) => `Joined ${dayOf(joinedAt)}`;

const DAY = 24 * 60 * 60 * 1000;

/** When an invitation was last sent: a new link always lasts the full time. */
export const invitedOn = (expires: Date) =>
  new Date(expires.getTime() - INVITE_LIFETIME_DAYS * DAY);

/** "Invited Mon 7 Dec. Expires Mon 14 Dec." ("Invited Mon 30 Nov." if expired). */
export function invitedLine(expires: Date, expired: boolean): string {
  const sent = `Invited ${dayOf(invitedOn(expires))}.`;
  return expired ? sent : `${sent} Expires ${dayOf(expires)}.`;
}

/** "Invitation expired Mon 7 Dec", when it has. */
export const expiredLine = (expires: Date, expired: boolean) =>
  expired ? `Invitation expired ${dayOf(expires)}` : null;

export const SENT_LINE = (email: string) =>
  `Invitation sent to ${email}. The link works for ${INVITE_LIFETIME_DAYS} days.`;
export const RESENT_LINE = (email: string) =>
  `Invitation sent again to ${email}. The earlier link no longer works.`;
export const CANCELLED_LINE = (email: string) =>
  `Invitation to ${email} cancelled.`;
export const NOT_EMAILED = (email: string) => ({
  title: "The invitation was saved, but the email did not go out.",
  text: `Use Resend on ${email} to try again.`,
});
export const GONE_LINE = "That invitation is no longer waiting.";

export const ALREADY_INVITED =
  "You already invited this address. Use Resend in Invitations you sent.";
