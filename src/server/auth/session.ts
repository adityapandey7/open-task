// Reading and ending the session inside a Next.js request.
import NextAuth, { type NextAuthConfig } from "next-auth";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { cache } from "react";
import { deleteSession, findActiveActor, type Actor } from "../identity";
import { authConfig, sessionCookieName } from "./config";
import { redeemSignInLink, type SignInResult } from "./links";

export type { Actor };

// Configured per call, so that builds need neither a secret nor a database.
const nextAuth = NextAuth(() => authConfig() as NextAuthConfig);

export const SIGN_IN_REQUIRED_PATH = "/sign-in?notice=required";

/**
 * The signed-in user with an active membership, or null. A deactivated user's
 * session counts for nothing.
 */
export const getActor = cache(async (): Promise<Actor | null> => {
  // Auth.js reads the clock and random bytes: never during a prerender.
  await connection();
  const session = await nextAuth.auth();
  const userId = session?.user?.id;
  return userId ? findActiveActor({ userId }) : null;
});

/**
 * Call at the top of every protected page, server function and route handler.
 * Nothing relies on proxy for this.
 */
export async function requireActor(): Promise<Actor> {
  return (await getActor()) ?? redirect(SIGN_IN_REQUIRED_PATH);
}

/** Uses a sign-in link and, if that works, sets the session cookie. */
export async function signInWithLink(
  token: unknown,
): Promise<SignInResult["status"]> {
  const jar = await cookies();
  const result = await redeemSignInLink(
    token,
    jar.get(sessionCookieName())?.value,
  );
  if (result.status === "signed-in") {
    for (const { name, value, options } of result.cookies) {
      jar.set(name, value, options);
    }
  }
  return result.status;
}

/**
 * Deletes the session and then clears its cookie. Not Auth.js's signOut: it
 * swallows a failed delete and clears the cookie anyway. Throws on failure,
 * leaving the cookie in place so that the user can try again.
 */
export async function endSession(): Promise<void> {
  const jar = await cookies();
  const name = sessionCookieName();
  const sessionToken = jar.get(name)?.value;
  if (sessionToken) await deleteSession(sessionToken);
  jar.set(name, "", {
    maxAge: 0,
    path: "/",
    httpOnly: true,
    sameSite: "lax",
    // A "__Secure-" cookie can only be replaced by a secure one.
    secure: name.startsWith("__Secure-"),
  });
}
