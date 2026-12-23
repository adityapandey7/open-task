// The list as the browser gets it: dates already worded, nothing more than shown.
import { isSameLocalDay, localDay } from "@/lib/dates";
import type { TeamList } from "@/server/auth/team";
import { toPendingView, type PendingView } from "../../_components/profile/view";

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
  /** Their personal data was erased: they cannot be reactivated. */
  erased: boolean;
  /** A new address that waits for them to confirm it. */
  pending: PendingView | null;
}

export function toRows({ invitations, people }: TeamList, now: Date) {
  const when = (at: Date) => (isSameLocalDay(at, now) ? "today" : localDay(at));
  const rows: PersonRow[] = people.map((person) => ({
    id: person.id,
    name: person.name ?? person.email,
    email: person.email,
    role: person.role,
    deactivated: person.deactivatedAt && when(person.deactivatedAt),
    erased: person.erased,
    pending: person.pending && toPendingView(person.pending),
  }));
  return {
    invitations: invitations.map((invitation): InvitationRow => {
      const { id, email, role, createdAt, expires, emailFailed } = invitation;
      const expiry = expires > now ? "Expires" : "Expired";
      return {
        id,
        email,
        role,
        when: `Invited ${when(createdAt)}. ${expiry} ${localDay(expires)}.`,
        emailFailed,
      };
    }),
    active: rows.filter((row) => !row.deactivated),
    deactivated: rows.filter((row) => row.deactivated),
  };
}
