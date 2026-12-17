// The Notifications panel of My profile (S59 mockup), staff only: it loads on
// its own, so the account and phone panels never wait for it, and it fails on its
// own with a retry and no table, so nothing is saved over choices never loaded.
import { RetryButton } from "@/app/(portal)/_components/retry-button";
import type { Actor } from "@/server/auth/session";
import { logFailure } from "@/server/log";
import { getOwnPreferences } from "@/server/work/notification-preferences";
import { NotificationSettings } from "./notification-settings";

export function NotificationsLoading() {
  return (
    <section
      className="pfpanel"
      id="notifications"
      aria-labelledby="nf-t"
      aria-busy="true"
    >
      <div className="pfhead">
        <h2 id="nf-t">Notifications</h2>
      </div>
      <p className="pfloading" role="status">
        Loading your notification choices...
      </p>
      <div aria-hidden="true">
        {[0, 1, 2, 3].map((row) => (
          <span key={row} className="skel row nskel" />
        ))}
      </div>
    </section>
  );
}

export async function NotificationsPanel({ actor }: { actor: Actor }) {
  const choices = await getOwnPreferences(actor).catch((error) => {
    logFailure("notification-preferences-load-failed", error);
    return undefined;
  });
  // A client user has no choices; this page is the staff one anyway.
  if (choices === null) return null;
  if (choices === undefined) {
    return (
      <section className="pfpanel" id="notifications" aria-labelledby="nf-t">
        <div className="pfhead">
          <h2 id="nf-t">Notifications</h2>
        </div>
        <div className="alert alert-danger" role="alert">
          <strong>We could not load your notification choices.</strong> Please
          try again.
          <div className="actions">
            <RetryButton />
          </div>
        </div>
      </section>
    );
  }
  return <NotificationSettings screen={actor.membershipId} initial={choices} />;
}
