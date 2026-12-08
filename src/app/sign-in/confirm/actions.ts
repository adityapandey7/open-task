"use server";

import { redirect } from "next/navigation";
import { signInWithLink } from "@/server/auth/session";

/** The only step that uses up a link. A POST, so Next checks its Origin. */
export async function confirmSignIn(token: unknown) {
  const status = await signInWithLink(token);
  // Redirecting here, with the new cookie, means this page is never re-rendered
  // as "already used". The destination is fixed.
  if (status === "signed-in") redirect("/home");
  return status;
}
