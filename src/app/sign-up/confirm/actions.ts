"use server";

import { redirect } from "next/navigation";
import { acceptPathThen, PRIVACY_ACCEPT_PATH } from "@/lib/privacy-notice";
import { signUpWithLink } from "@/server/auth/session";
import { offeredTemplates } from "@/server/template-registry";

/** Setup step 2 of 2: the template picker. */
const SETUP_HREF = "/settings/templates?setup=1";

/** The only step that uses up a link. A POST, so Next checks its Origin. */
export async function confirmSignUp(token: unknown) {
  const status = await signUpWithLink(token);
  // Redirecting here, with the new cookie, means this page is never re-rendered
  // as "already used". The destination is fixed.
  // A new Admin's workspace is empty, so the next step is the template picker
  // (E09 S71) when any template is offered; otherwise straight to My Work.
  if (status === "created") {
    // The privacy notice comes first (S92), then the step chosen here.
    redirect(
      (await offeredTemplates()).length > 0
        ? acceptPathThen(SETUP_HREF)
        : PRIVACY_ACCEPT_PATH,
    );
  }
  return status;
}
