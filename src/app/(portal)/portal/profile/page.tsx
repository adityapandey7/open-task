// My profile in the client portal (S40): the signed-in client user's own phone
// number and WhatsApp choice. Colleagues never see either.
import type { Metadata } from "next";
import {
  ProfileLoading,
  ProfilePage,
} from "../../../_components/profile/profile-page";
import { PortalPage } from "../../_components/portal-page";

export const metadata: Metadata = {
  title: "My profile - Open Task",
};

export default function PortalProfile() {
  return (
    <PortalPage fallback={<ProfileLoading />}>
      {({ actor, workspaceName, companyName }) => (
        <ProfilePage
          actor={actor}
          lead={`Your own details for the ${workspaceName} portal. Only you can change your phone number and WhatsApp choice. Your number is not shown to your colleagues at ${companyName}.`}
          account={[
            ["Name", actor.name?.trim() || "Not set"],
            ["Email", actor.email],
            ["Company", companyName],
          ]}
          company={{ workspace: workspaceName, name: companyName }}
          workspace={workspaceName}
        />
      )}
    </PortalPage>
  );
}
