// Where each person wants one event to go (E07 S59). The pipeline asks it for
// the in-app list; the email and WhatsApp senders (S60, S61) ask it too.
// WhatsApp here is only the choice: a sender still checks the number and the
// opt-in at delivery. No Next.js imports.
import {
  channelsFor,
  type ChannelChoices,
} from "../../lib/notification-prefs";
import type { NotificationEventKind } from "../../lib/notification";
import type { ScopedData } from "../data";

/** One entry for each id asked about; no stored choice means the starting one. */
export async function resolveChannels(
  data: Pick<ScopedData, "notificationPreferences">,
  membershipIds: string[],
  event: NotificationEventKind | "DAILY_DIGEST",
): Promise<Map<string, ChannelChoices>> {
  const rows = await data.notificationPreferences.listFor(membershipIds);
  return new Map(
    membershipIds.map((id) => [
      id,
      channelsFor(
        rows.filter((row) => row.membershipId === id),
        event,
      ),
    ]),
  );
}
