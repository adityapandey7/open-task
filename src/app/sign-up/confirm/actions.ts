"use server";

import { redirect } from "next/navigation";
import { signUpWithLink } from "@/server/auth/session";

/** The only step that uses up a link. A POST, so Next checks its Origin. */
export async function confirmSignUp(token: unknown) {
  const status = await signUpWithLink(token);
  // Redirecting here, with the new cookie, means this page is never re-rendered
  // as "already used". The destination is fixed.
  if (status === "created") redirect("/home");
  return status;
}
