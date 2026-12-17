// The person's own notifications (E07 S58): reached from the bell panel and by
// address, not from the navigation. It is no area of the team's: every staff
// role may open it and it shows only the viewer's own notifications. A client
// user has no inbox; the portal has no page like it.
import type { Metadata } from "next";
import { RetryButton } from "@/app/(portal)/_components/retry-button";
import { requireViewer } from "@/server/auth/viewer";
import { logFailure } from "@/server/log";
import { getNotificationPage } from "@/server/work/notifications";
import { SameViewer } from "../_components/shell-context";
import {
  NotificationHead,
  NotificationList,
} from "../_components/notifications/notification-list";

export const metadata: Metadata = {
  title: "Notifications - Open Task",
};

type Search = Promise<Record<string, string | string[] | undefined>>;

const first = (value: string | string[] | undefined) =>
  Array.isArray(value) ? value[0] : value;

// The loading state is loading.tsx beside this file.
export default async function NotificationsPage({
  searchParams,
}: {
  searchParams: Search;
}) {
  const { actor } = await requireViewer();
  const raw = await searchParams;
  const data = await getNotificationPage(actor, first(raw.page), new Date()).catch(
    (error) => {
      logFailure("notifications-load-failed", error);
      return undefined;
    },
  );
  return (
    <SameViewer identity={actor.membershipId}>
      {data === undefined || data === null ? (
        <div className="npage">
          <NotificationHead busy={false} disabled />
          <div className="alert alert-danger" role="alert">
            <strong>We could not load your notifications.</strong> Please try
            again.
            <div className="actions">
              <RetryButton />
            </div>
          </div>
        </div>
      ) : (
        <NotificationList
          screen={actor.membershipId}
          data={data}
          noAccess={first(raw.notice) === "no-access"}
        />
      )}
    </SameViewer>
  );
}
