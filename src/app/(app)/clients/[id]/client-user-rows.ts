// The client users as the browser gets them: dates already worded.
import { isSameLocalDay, localDay } from "@/lib/dates";
import type { ClientUserRow } from "@/server/auth/client-users";

export type ClientUserView =
  | {
      kind: "active" | "deactivated";
      /** The membership id. */
      id: string;
      name: string;
      email: string;
      /** "Joined 3 Nov" or "Deactivated 2 Dec". */
      when: string;
      /** Their personal data was erased: they cannot be reactivated. */
      erased: boolean;
    }
  | {
      kind: "invited";
      /** The invitation id. */
      id: string;
      email: string;
      /** "Invited 9 Dec. Expires 16 Dec." (or "Invited 1 Dec." if expired). */
      when: string;
      /** "Invitation expired 8 Dec", when it has. */
      expired: string | null;
      emailFailed: boolean;
    };

export function toClientUserViews(
  rows: ClientUserRow[],
  now: Date,
): ClientUserView[] {
  const when = (at: Date) => (isSameLocalDay(at, now) ? "today" : localDay(at));
  return rows.map((row): ClientUserView => {
    switch (row.kind) {
      case "active":
        return {
          kind: "active",
          id: row.id,
          name: row.name,
          email: row.email,
          when: `Joined ${when(row.joinedAt)}`,
          erased: false,
        };
      case "deactivated":
        return {
          kind: "deactivated",
          id: row.id,
          name: row.name,
          email: row.email,
          when: `Deactivated ${when(row.deactivatedAt)}`,
          erased: row.erased,
        };
      case "invited":
        return {
          kind: "invited",
          id: row.id,
          email: row.email,
          when: row.expired
            ? `Invited ${when(row.invitedAt)}.`
            : `Invited ${when(row.invitedAt)}. Expires ${localDay(row.expires)}.`,
          expired: row.expired ? `Invitation expired ${localDay(row.expires)}` : null,
          emailFailed: row.emailFailed,
        };
    }
  });
}
