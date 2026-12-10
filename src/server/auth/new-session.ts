// A session made by this app rather than by Auth.js (sign-up and invitations).
import { randomUUID } from "node:crypto";
import { SESSION_LIFETIME_SECONDS, sessionCookieName } from "./config";
import type { AuthCookie } from "./links";

export function newSession(replaces?: string) {
  const name = sessionCookieName();
  const sessionToken = randomUUID();
  const expires = new Date(Date.now() + SESSION_LIFETIME_SECONDS * 1000);
  const cookie: AuthCookie = {
    name,
    value: sessionToken,
    // As Auth.js sets it when signing in.
    options: {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      secure: name.startsWith("__Secure-"),
      expires,
    },
  };
  return { session: { sessionToken, expires, replaces }, cookie };
}
