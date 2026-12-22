"use server";

import { redirect } from "next/navigation";
import { acceptPathThen } from "@/lib/privacy-notice";
import { joinWithInvite } from "@/server/auth/session";

/** The only step that uses up an invitation. A POST, so Next checks its Origin. */
export async function acceptInvite(token: unknown, name: unknown) {
  const result = await joinWithInvite(token, name);
  // Redirecting here, with the new cookie, means this page is never re-rendered
  // as "already used". The destination is fixed.
  if (result.status === "joined") {
    // A new person has not accepted the privacy notice: it comes first (S92).
    redirect(
      acceptPathThen(result.client ? "/portal?welcome=1" : "/home?welcome=1"),
    );
  }
  return result;
}
