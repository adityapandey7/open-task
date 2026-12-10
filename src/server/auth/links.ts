// Issuing, inspecting and using sign-in links. No Next.js imports, so this is
// testable on its own; callers handle cookies.
import { createHash } from "node:crypto";
import { Auth, raw, skipCSRFCheck } from "@auth/core";
import { emailError, normalizeEmail } from "../../lib/email-address";
import {
  findSignInLink,
  hasActiveMembership,
  identityDb,
  inTransaction,
  type IdentityDb,
} from "../identity";
import { codedError, logFailure } from "../log";
import {
  appOrigin,
  authConfig,
  authSecret,
  BASE_PATH,
  PROVIDER_ID,
  sessionCookieName,
} from "./config";
import { resendPendingInvitations } from "./invites";

export interface AuthCookie {
  name: string;
  value: string;
  options: Record<string, unknown>;
}

/** Calls an Auth.js action in-process and returns the cookies it wants set. */
async function runAuth(request: Request, db: IdentityDb) {
  const result: unknown = await Auth(request, {
    ...authConfig(db),
    raw,
    // Callers are server functions, which Next protects by checking Origin.
    skipCSRFCheck,
  });
  // A Response here means Auth.js failed in a way it did not throw.
  if (result instanceof Response) {
    throw codedError("AUTH_REFUSED", "Auth.js refused the request.");
  }
  return result as { cookies?: AuthCookie[] };
}

/**
 * Looks the address up and returns the work still to do. Only a known, active
 * user gets a sign-in link; someone only invited gets their invitation again.
 * Before returning, every address costs the same single query;
 * run the returned function after responding, so that issuing and sending the
 * link are not part of the response time. That removes the measurable
 * difference in work, but does not promise identical timing.
 *
 * Throws only for failures that do not depend on the address.
 */
export async function prepareSignInLink(
  address: string,
  client?: IdentityDb,
): Promise<() => Promise<void>> {
  if (emailError(address)) throw new Error("Not an email address.");
  const email = normalizeEmail(address);
  authSecret();
  const origin = appOrigin();
  const db = identityDb(client);
  const eligible = await hasActiveMembership(email, db);

  return async () => {
    if (!eligible) return resendPendingInvitations(email, db);
    await runAuth(
      new Request(new URL(`${BASE_PATH}/signin/${PROVIDER_ID}`, origin), {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ email }),
      }),
      db,
    );
  };
}

export type LinkState =
  | { status: "valid"; email: string }
  | { status: "expired" }
  | { status: "used" };

// Auth.js makes 32 random bytes in hex.
const TOKEN = /^[0-9a-f]{64}$/;

/**
 * Reads a link without using it. A token that matches nothing is reported as
 * expired, and so is one whose user may no longer sign in.
 */
export async function inspectSignInLink(
  token: unknown,
  client?: IdentityDb,
): Promise<LinkState> {
  if (typeof token !== "string" || !TOKEN.test(token)) {
    return { status: "expired" };
  }
  // The same hash Auth.js stores: SHA-256 of token and secret.
  const hash = createHash("sha256")
    .update(`${token}${authSecret()}`)
    .digest("hex");
  const db = identityDb(client);
  const link = await findSignInLink(hash, db);
  if (!link) return { status: "expired" };
  if (link.consumedAt) return { status: "used" };
  if (link.expires.getTime() <= Date.now()) return { status: "expired" };
  if (!(await hasActiveMembership(link.identifier, db))) {
    return { status: "expired" };
  }
  return { status: "valid", email: link.identifier };
}

export type SignInResult =
  | { status: "signed-in"; cookies: AuthCookie[] }
  | { status: "expired" | "used" | "failed" };

/**
 * Uses a link. Marking it used and creating the session happen together, so a
 * failure leaves the link usable.
 */
export async function redeemSignInLink(
  token: unknown,
  currentSessionToken?: string,
  client?: IdentityDb,
): Promise<SignInResult> {
  try {
    const db = identityDb(client);
    const link = await inspectSignInLink(token, db);
    if (link.status !== "valid") return link;

    const url = new URL(`${BASE_PATH}/callback/${PROVIDER_ID}`, appOrigin());
    url.searchParams.set("token", token as string);
    url.searchParams.set("email", link.email);
    // Passing the old session lets Auth.js end it when switching users.
    const headers = new Headers();
    if (currentSessionToken) {
      headers.set(
        "cookie",
        `${sessionCookieName()}=${encodeURIComponent(currentSessionToken)}`,
      );
    }

    try {
      const cookies = await inTransaction(db, async (tx) => {
        const result = await runAuth(new Request(url, { headers }), tx);
        const session = (result.cookies ?? []).filter(
          (c) => c.name === sessionCookieName() && c.value,
        );
        if (session.length === 0) {
          throw codedError("NO_SESSION", "No session was created.");
        }
        return session;
      });
      return { status: "signed-in", cookies };
    } catch (error) {
      // Someone else may have used it between the check and the attempt.
      const now = await inspectSignInLink(token, db);
      if (now.status !== "valid") return now;
      throw error;
    }
  } catch (error) {
    logFailure("sign-in-failed", error);
    return { status: "failed" };
  }
}
