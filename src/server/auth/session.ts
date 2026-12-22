// Reading and ending the session inside a Next.js request.
import NextAuth, { type NextAuthConfig } from "next-auth";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { cache } from "react";
import {
  PRIVACY_ACCEPT_PATH,
  PRIVACY_NOTICE_VERSION,
} from "../../lib/privacy-notice";
import { deleteSession, findActiveActor, type Actor } from "../identity";
import { requestNoticeVersion } from "../jobs/test-clock";
import { noticeRequired } from "./privacy";
import { authConfig, sessionCookieName } from "./config";
import {
  inspectInviteLink,
  redeemInviteLink,
  type InviteResult,
} from "./invites";
import {
  redeemSignInLink,
  type AuthCookie,
  type SignInResult,
} from "./links";
import { redeemSignUpLink, type SignUpResult } from "./sign-up";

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

/** The privacy notice version in force for this request. */
export async function currentNoticeVersion(): Promise<number> {
  return requestNoticeVersion(await headers(), PRIVACY_NOTICE_VERSION);
}

/** Whether this signed-in user still has to accept the notice (once per request). */
const mustAcceptNotice = cache(async (userId: string): Promise<boolean> =>
  noticeRequired({ userId }, await currentNoticeVersion()),
);

/**
 * Call at the top of every protected page, server function and route handler.
 * Nothing relies on proxy for this. Someone who has not accepted the current
 * privacy notice is sent to accept it first (E11 S92); the accept page and
 * signing out do not come through here.
 */
export async function requireActor(): Promise<Actor> {
  const actor = (await getActor()) ?? redirect(SIGN_IN_REQUIRED_PATH);
  if (await mustAcceptNotice(actor.userId)) redirect(PRIVACY_ACCEPT_PATH);
  return actor;
}

/** Runs a link's redemption and sets whatever session cookie it produces. */
async function redeemWithCookies<
  Result extends { status: string; cookies?: AuthCookie[] },
>(
  redeem: (currentSessionToken?: string) => Promise<Result>,
): Promise<Result["status"]> {
  const jar = await cookies();
  const result = await redeem(jar.get(sessionCookieName())?.value);
  for (const { name, value, options } of result.cookies ?? []) {
    jar.set(name, value, options);
  }
  return result.status;
}

/** Uses a sign-in link and, if that works, sets the session cookie. */
export function signInWithLink(
  token: unknown,
): Promise<SignInResult["status"]> {
  return redeemWithCookies<SignInResult>((current) =>
    redeemSignInLink(token, current),
  );
}

/** Uses a sign-up link and, if that works, signs the new Admin in. */
export function signUpWithLink(
  token: unknown,
): Promise<SignUpResult["status"]> {
  return redeemWithCookies<SignUpResult>((current) =>
    redeemSignUpLink(token, current),
  );
}

export type JoinResult =
  | {
      status:
        | Exclude<InviteResult["status"], "invalid" | "joined">
        | "signed-in-other";
    }
  /** `client`: a client user, who lands in the portal. */
  | { status: "joined"; client: boolean }
  | { status: "invalid"; error: string };

/**
 * Uses an invitation and, if that works, signs the new person in. Someone signed
 * in as somebody else is refused, and the invitation is not used.
 */
export async function joinWithInvite(
  token: unknown,
  name: unknown,
): Promise<JoinResult> {
  const link = await inspectInviteLink(token);
  if (link.status === "valid") {
    const actor = await getActor();
    if (actor && actor.email !== link.email) {
      return { status: "signed-in-other" };
    }
  }
  let error = "";
  let client = false;
  const status = await redeemWithCookies<InviteResult>(async (current) => {
    const result = await redeemInviteLink(token, name, current);
    if (result.status === "invalid") error = result.error;
    if (result.status === "joined") client = result.role === "CLIENT";
    return result;
  });
  if (status === "invalid") return { status, error };
  return status === "joined" ? { status, client } : { status };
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
