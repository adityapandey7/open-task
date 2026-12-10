// The list as the browser gets it: dates already worded, nothing more than shown.
import { day } from "@/lib/dates";
import type { TeamList } from "@/server/auth/team";

export interface InvitationRow {
  id: string;
  email: string;
  role: TeamList["people"][number]["role"];
  when: string;
  emailFailed: boolean;
}

export interface PersonRow {
  /** The membership id. */
  id: string;
  name: string;
  email: string;
  role: TeamList["people"][number]["role"];
  /** For a deactivated person, when that happened. */
  deactivated: string | null;
}

const isSameDay = (a: Date, b: Date) =>
  a.toISOString().slice(0, 10) === b.toISOString().slice(0, 10);

export function toRows({ invitations, people }: TeamList, now: Date) {
  const when = (date: Date) => (isSameDay(date, now) ? "today" : day(date));
  const rows: PersonRow[] = people.map((person) => ({
    id: person.id,
    name: person.name ?? person.email,
    email: person.email,
    role: person.role,
    deactivated: person.deactivatedAt && when(person.deactivatedAt),
  }));
  return {
    invitations: invitations.map((invitation): InvitationRow => {
      const { id, email, role, createdAt, expires, emailFailed } = invitation;
      const expiry = expires > now ? "Expires" : "Expired";
      return {
        id,
        email,
        role,
        when: `Invited ${when(createdAt)}. ${expiry} ${day(expires)}.`,
        emailFailed,
      };
    }),
    active: rows.filter((row) => !row.deactivated),
    deactivated: rows.filter((row) => row.deactivated),
  };
}
