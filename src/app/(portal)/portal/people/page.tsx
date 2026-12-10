// People at the viewer's company: colleagues by name, and the invitations the
// viewer sent (S32 mockup).
import type { Metadata } from "next";
import {
  expiredLine,
  invitedLine,
  joinedLine,
} from "@/lib/portal-people";
import type { PortalViewer } from "@/server/auth/viewer";
import { logFailure } from "@/server/log";
import { getPortalPeople, type PortalPeople } from "@/server/portal/people";
import { PortalPage } from "../../_components/portal-page";
import { PeopleLoading } from "../../_components/portal-states";
import { RetryButton } from "../../_components/retry-button";
import {
  PeopleView,
  type InvitationView,
  type PersonView,
} from "./people-view";

export const metadata: Metadata = {
  title: "Your team - Open Task",
};

export default function PortalPeoplePage() {
  return (
    <PortalPage fallback={<PeopleLoading />}>
      {(viewer) => <People viewer={viewer} />}
    </PortalPage>
  );
}

function toViews({ people, invitations }: PortalPeople) {
  return {
    people: people.map(
      (person): PersonView => ({
        name: person.name,
        you: person.you,
        when: joinedLine(person.joinedAt),
      }),
    ),
    invitations: invitations.map(
      (invitation): InvitationView => ({
        id: invitation.id,
        email: invitation.email,
        when: invitedLine(invitation.expires, invitation.expired),
        expired: expiredLine(invitation.expires, invitation.expired),
        emailFailed: invitation.emailFailed,
      }),
    ),
  };
}

async function People({
  viewer: { actor, workspaceName, companyName },
}: {
  viewer: PortalViewer;
}) {
  // Wording the dates is part of loading: a date it cannot read fails here,
  // not past the page's own message.
  const found = await getPortalPeople(actor)
    .then((loaded) => loaded && toViews(loaded))
    .catch((error) => {
      logFailure("portal-people-load-failed", error);
      return "failed" as const;
    });
  return (
    <>
      <h1>People at {companyName}</h1>
      <p className="lead">
        Colleagues who can see the work {workspaceName} shares with{" "}
        {companyName}.
      </p>
      {found === "failed" || found === null ? (
        <section className="ppsect">
          <div className="pptop">
            <h2>Your team</h2>
          </div>
          <div className="alert alert-danger" role="alert">
            <strong>We could not load your team.</strong> Please try again.
            <div className="actions">
              <RetryButton />
            </div>
          </div>
        </section>
      ) : (
        <PeopleView
          viewer={actor.membershipId}
          workspaceName={workspaceName}
          companyName={companyName}
          people={found.people}
          invitations={found.invitations}
        />
      )}
    </>
  );
}
