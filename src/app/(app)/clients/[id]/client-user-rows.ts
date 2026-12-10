// The client users as the browser gets them: dates already worded.
import { day } from "@/lib/dates";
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

const isSameDay = (a: Date, b: Date) =>
  a.toISOString().slice(0, 10) === b.toISOString().slice(0, 10);

export function toClientUserViews(
  rows: ClientUserRow[],
  now: Date,
): ClientUserView[] {
  const when = (date: Date) => (isSameDay(date, now) ? "today" : day(date));
  return rows.map((row): ClientUserView => {
    switch (row.kind) {
      case "active":
        return {
          kind: "active",
          id: row.id,
          name: row.name,
          email: row.email,
          when: `Joined ${when(row.joinedAt)}`,
        };
      case "deactivated":
        return {
          kind: "deactivated",
          id: row.id,
          name: row.name,
          email: row.email,
          when: `Deactivated ${when(row.deactivatedAt)}`,
        };
      case "invited":
        return {
          kind: "invited",
          id: row.id,
          email: row.email,
          when: row.expired
            ? `Invited ${when(row.invitedAt)}.`
            : `Invited ${when(row.invitedAt)}. Expires ${day(row.expires)}.`,
          expired: row.expired ? `Invitation expired ${day(row.expires)}` : null,
          emailFailed: row.emailFailed,
        };
    }
  });
}
