// My profile (S40): the signed-in person's own phone number and WhatsApp choice.
// It is no area of the team's: every role may open it, and it shows only the
// person themselves, so nothing in the address names anyone.
import type { Metadata } from "next";
import { Suspense } from "react";
import { ROLE_LABELS } from "@/server/policy/areas";
import { requireViewer } from "@/server/auth/viewer";
import { ProfileLoading, ProfilePage } from "../../_components/profile/profile-page";
import { SameViewer } from "../_components/shell-context";
import {
  NotificationsLoading,
  NotificationsPanel,
} from "./notifications-panel";

export const metadata: Metadata = {
  title: "My profile - Open Task",
};

export default function StaffProfile() {
  return (
    <Suspense fallback={<ProfileLoading />}>
      <Profile />
    </Suspense>
  );
}

async function Profile() {
  const { actor, workspaceName } = await requireViewer();
  return (
    <SameViewer identity={actor.membershipId}>
      <ProfilePage
        actor={actor}
        lead={`Your own details at ${workspaceName}. Only you can change your phone number, your WhatsApp choice and your notification choices. Admins and Managers cannot change them for you.`}
        account={[
          ["Name", actor.name?.trim() || "Not set"],
          ["Email", actor.email],
          ["Workspace", workspaceName],
          ["Role", ROLE_LABELS[actor.role]],
        ]}
        company={null}
        workspace={workspaceName}
        notifications={
          <Suspense fallback={<NotificationsLoading />}>
            <NotificationsPanel actor={actor} />
          </Suspense>
        }
      />
    </SameViewer>
  );
}
