// My profile for staff and for the portal (S40 mockup): the person's own
// account details, then the phone and WhatsApp form. Only the signed-in person's
// own record is ever loaded.
import type { ReactNode } from "react";
import { RetryButton } from "@/app/(portal)/_components/retry-button";
import { getOwnProfile } from "@/server/auth/profile";
import type { Actor } from "@/server/auth/session";
import { logFailure } from "@/server/log";
import { ProfileForm } from "./profile-form";
import { toView } from "./view";
import { WhatsAppStateProvider } from "./whatsapp-state";

export const PROFILE_TITLE = "My profile";

/** One row of "Your account". */
export type AccountRow = [label: string, value: string];

function Lead({ children }: { children: string }) {
  return <p className="lead">{children}</p>;
}

/** While the page loads: the heading stays, and shapes stand in for the rest. */
export function ProfileLoading() {
  return (
    <div className="pf">
      <h1>{PROFILE_TITLE}</h1>
      <Lead>
        Your own details. Only you can change your phone number and WhatsApp
        choice.
      </Lead>
      <p className="pfloading" role="status">
        Loading your profile...
      </p>
      <section className="pfpanel" aria-hidden="true">
        <span className="skel" style={{ width: 140 }} />
        <span className="skel" style={{ width: 220 }} />
        <span className="skel" style={{ width: 120 }} />
      </section>
      <section className="pfpanel" aria-hidden="true">
        <span className="skel" style={{ width: 160, height: 18 }} />
        <span className="skel row" style={{ marginTop: 16, height: 44 }} />
        <span className="skel row" style={{ marginTop: 16, height: 44 }} />
        <span className="skel" style={{ width: "60%", marginTop: 16 }} />
        <span className="skel" style={{ width: "90%" }} />
      </section>
    </div>
  );
}

export async function ProfilePage({
  actor,
  lead,
  account,
  company,
  workspace,
  notifications,
}: {
  actor: Actor;
  lead: string;
  account: AccountRow[];
  /** Set for the portal; staff pass null. */
  company: { workspace: string; name: string } | null;
  /** The workspace's name; the staff consent wording names it. */
  workspace: string;
  /** Staff only: the notification choices, after the phone panel (S59). */
  notifications?: ReactNode;
}) {
  const view = await getOwnProfile(actor)
    .then((profile) => profile && toView(profile))
    .catch((error) => {
      logFailure("profile-load-failed", error);
      return null;
    });
  return (
    <div className={notifications ? "pf pf-wide" : "pf"}>
      <h1>{PROFILE_TITLE}</h1>
      <Lead>{lead}</Lead>
      {view === null ? (
        <div className="alert alert-danger" role="alert">
          <strong>We could not load your profile.</strong> Please try again.
          <div className="actions">
            <RetryButton />
          </div>
        </div>
      ) : (
        <>
          <section className="pfpanel" aria-labelledby="pf-account">
            <h2 id="pf-account">Your account</h2>
            <dl className="pfacct">
              {account.map(([label, value]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          </section>
          <WhatsAppStateProvider initial={{ phone: view.phone, on: view.on }}>
            <ProfileForm
              screen={actor.membershipId}
              initial={view}
              company={company}
              workspace={workspace}
            />
            {notifications}
          </WhatsAppStateProvider>
        </>
      )}
    </div>
  );
}
