// The client's Activity log (S39 mockup): what has happened on the work shared
// with their company, from a whitelist of events, newest first by day.
import type { Metadata } from "next";
import type { PortalViewer } from "@/server/auth/viewer";
import { logFailure } from "@/server/log";
import { getPortalActivity } from "@/server/portal/read";
import { PortalPage } from "../../_components/portal-page";
import { ActivityLoading } from "../../_components/portal-states";
import { RetryButton } from "../../_components/retry-button";
import { ActivityFeed } from "./feed";

export const metadata: Metadata = {
  title: "Activity - Open Task",
};

export default function PortalActivityPage() {
  return (
    <PortalPage fallback={<ActivityLoading />}>
      {(viewer) => <Activity viewer={viewer} />}
    </PortalPage>
  );
}

async function Activity({
  viewer: { actor, workspaceName, companyName },
}: {
  viewer: PortalViewer;
}) {
  const first = await getPortalActivity(actor).catch((error) => {
    logFailure("portal-activity-load-failed", error);
    return "failed" as const;
  });
  return (
    <>
      <h1>Activity</h1>
      <p className="lead">
        What has happened on the work {workspaceName} has shared with{" "}
        {companyName}, newest first. Times are in India Standard Time.
      </p>
      {first === "failed" || first === null ? (
        <div className="alert alert-danger" role="alert">
          <strong>We could not load your activity.</strong> Check your
          connection and try again.
          <div className="actions">
            <RetryButton />
          </div>
        </div>
      ) : first.events.length === 0 ? (
        <section className="empty" aria-label="No activity">
          <h2>Nothing has happened on your shared work yet</h2>
          <p>
            When the team shares a task, adds a version or something changes,
            you will see it here.
          </p>
        </section>
      ) : (
        <ActivityFeed
          screen={actor.membershipId}
          workspaceName={workspaceName}
          initial={first}
        />
      )}
    </>
  );
}
