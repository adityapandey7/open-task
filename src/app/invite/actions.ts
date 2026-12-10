"use server";

import { redirect } from "next/navigation";
import { joinWithInvite } from "@/server/auth/session";

/** The only step that uses up an invitation. A POST, so Next checks its Origin. */
export async function acceptInvite(token: unknown, name: unknown) {
  const result = await joinWithInvite(token, name);
  // Redirecting here, with the new cookie, means this page is never re-rendered
  // as "already used". The destination is fixed.
  if (result.status === "joined") {
    redirect(result.client ? "/portal?welcome=1" : "/home?welcome=1");
  }
  return result;
}
