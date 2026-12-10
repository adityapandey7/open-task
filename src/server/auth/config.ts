// Auth.js configuration. Auth.js is only ever driven from the server: its
// /api/auth routes are deliberately not mounted.
import type { AuthConfig } from "@auth/core";
import { normalizeEmail } from "../../lib/email-address";
import { sendEmail } from "../email";
import {
  createAuthAdapter,
  hasActiveMembership,
  identityDb,
  type IdentityDb,
} from "../identity";
import { codedError, logFailure } from "../log";

export const LINK_LIFETIME_SECONDS = 15 * 60;
// Auth.js's own default, named because sign-up creates sessions too.
export const SESSION_LIFETIME_SECONDS = 30 * 24 * 60 * 60;
export const BASE_PATH = "/api/auth";
export const PROVIDER_ID = "email";
export const CONFIRM_PATH = "/sign-in/confirm";

export function authSecret(): string {
  const secret = process.env.AUTH_SECRET;
  if (!secret || secret.length < 32) {
    throw codedError(
      "AUTH_SECRET_INVALID",
      "AUTH_SECRET must be set to at least 32 characters.",
    );
  }
  return secret;
}

/**
 * Where the app is served. Links are built from this and never from request
 * headers, which a caller can forge.
 */
export function appOrigin(): URL {
  const url = process.env.AUTH_URL;
  if (!url) {
    throw codedError(
      "AUTH_URL_MISSING",
      "AUTH_URL must be set to the app's own address.",
    );
  }
  return new URL(new URL(url).origin);
}

export function sessionCookieName(): string {
  const prefix = appOrigin().protocol === "https:" ? "__Secure-" : "";
  return `${prefix}authjs.session-token`;
}

function signInEmail(token: string): { subject: string; body: string } {
  const url = new URL(CONFIRM_PATH, appOrigin());
  url.searchParams.set("token", token);
  return {
    subject: "Your Open Task sign-in link",
    body: [
      "Open this link to sign in to Open Task:",
      url.toString(),
      "The link works once and expires in 15 minutes.",
      "Did not ask for this? You can ignore this email.",
    ].join("\n\n"),
  };
}

export function authConfig(client?: IdentityDb): AuthConfig {
  const db = identityDb(client);
  return {
    adapter: createAuthAdapter(db),
    secret: authSecret(),
    basePath: BASE_PATH,
    trustHost: true,
    useSecureCookies: appOrigin().protocol === "https:",
    session: { strategy: "database", maxAge: SESSION_LIFETIME_SECONDS },
    // Codes only: messages and causes may quote a token or an address.
    logger: {
      error: (error) => logFailure("authjs", error),
      warn: (code) => console.warn("[auth]", code),
      debug: () => {},
    },
    providers: [
      {
        id: PROVIDER_ID,
        type: "email",
        name: "Email",
        maxAge: LINK_LIFETIME_SECONDS,
        normalizeIdentifier: normalizeEmail,
        async sendVerificationRequest({ identifier, token }) {
          // A delivery failure is recorded on the outbox row, not thrown.
          await sendEmail(
            { to: identifier, ...signInEmail(token) },
            { db: identityDb(client) },
          );
        },
      },
    ],
    callbacks: {
      // Runs both when a link is requested and when it is used.
      async signIn({ user }) {
        if (!user.email) return false;
        return hasActiveMembership(user.email, db);
      },
      session({ session, user }) {
        return {
          user: { id: user.id, email: user.email, name: user.name },
          expires: new Date(session.expires).toISOString(),
        };
      },
    },
  } as AuthConfig;
}
