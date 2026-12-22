// Issuing, inspecting and using sign-up links. No Next.js imports, so this is
// testable on its own; callers handle cookies. These links are not Auth.js
// tokens: they live in their own table, so neither kind works as the other.
import { createHash, randomBytes } from "node:crypto";
import { checkSignUp, type SignUpDetails } from "../../lib/sign-up";
import { TERMS_VERSION } from "../../lib/terms";
import { sendEmail } from "../email";
import {
  completeSignUp,
  createSignUpRequest,
  findAccountState,
  findSignUpRequest,
  identityDb,
  type AccountState,
  type IdentityDb,
} from "../identity";
import { logFailure } from "../log";
import {
  appOrigin,
  authSecret,
  LINK_LIFETIME_SECONDS,
} from "./config";
import type { AuthCookie } from "./links";
import { newSession } from "./new-session";

export const SIGN_UP_CONFIRM_PATH = "/sign-up/confirm";

const TOKEN = /^[0-9a-f]{64}$/;

const hashOf = (token: string) =>
  createHash("sha256")
    .update(`sign-up:${token}${authSecret()}`)
    .digest("hex");

// None of these repeats the typed names, so the form cannot be used to send
// someone else's text.
function accountEmail(state: Exclude<AccountState, "none">) {
  if (state === "active") {
    return {
      subject: "You already have an Open Task account",
      body: [
        "Someone, probably you, tried to create a workspace with this email address. This address already has an account, so no new workspace was created.",
        "Sign in here:",
        new URL("/sign-in", appOrigin()).toString(),
        "Each account belongs to one workspace. To create another, use a different email address.",
        "Did not ask for this? You can ignore this email.",
      ].join("\n\n"),
    };
  }
  return {
    subject: "Your Open Task account is not active",
    body: [
      "Someone, probably you, tried to create a workspace with this email address. This address belongs to an account that has been deactivated, so no new workspace was created.",
      "To get access again, ask the Admin of your workspace. To create a separate workspace, use a different email address.",
      "Did not ask for this? You can ignore this email.",
    ].join("\n\n"),
  };
}

function confirmationEmail(token: string) {
  const url = new URL(SIGN_UP_CONFIRM_PATH, appOrigin());
  url.searchParams.set("token", token);
  return {
    subject: "Confirm your Open Task workspace",
    body: [
      "Open this link to finish creating your Open Task workspace:",
      url.toString(),
      "The link works once and expires in 15 minutes.",
      "Did not ask for this? You can ignore this email. Nothing will be created.",
    ].join("\n\n"),
  };
}

/**
 * Looks the address up and returns the work still to do. As for sign-in, every
 * address costs the same single query before this returns; run the returned
 * function after responding.
 *
 * Call it only for a form whose Terms box was ticked for the version in force
 * (checkSignUpForm): the request says so, and using its link records it.
 *
 * Throws only for failures that do not depend on the address.
 */
export async function prepareSignUpEmail(
  input: SignUpDetails,
  client?: IdentityDb,
): Promise<() => Promise<void>> {
  const check = checkSignUp(input);
  if (check.status !== "ok") throw new Error("Not valid sign-up details.");
  const { details } = check;
  authSecret();
  appOrigin();
  const db = identityDb(client);
  const state = await findAccountState(details.email, db);

  return async () => {
    let message;
    if (state === "none") {
      const token = randomBytes(32).toString("hex");
      await createSignUpRequest(
        details,
        {
          tokenHash: hashOf(token),
          expires: new Date(Date.now() + LINK_LIFETIME_SECONDS * 1000),
          termsVersion: TERMS_VERSION,
        },
        db,
      );
      message = confirmationEmail(token);
    } else {
      message = accountEmail(state);
    }
    // A delivery failure is recorded on the outbox row, not thrown.
    await sendEmail({ to: details.email, ...message }, { db });
  };
}

export type SignUpLinkState =
  | ({ status: "valid" } & SignUpDetails)
  | { status: "expired" }
  | { status: "used" }
  | { status: "has-account"; email: string };

/**
 * Reads a link without using it. A token that matches nothing is reported as
 * expired.
 */
export async function inspectSignUpLink(
  token: unknown,
  client?: IdentityDb,
): Promise<SignUpLinkState> {
  if (typeof token !== "string" || !TOKEN.test(token)) {
    return { status: "expired" };
  }
  const db = identityDb(client);
  const hash = hashOf(token);
  const request = await findSignUpRequest(hash, db);
  if (!request) return { status: "expired" };
  if (request.consumedAt) return { status: "used" };
  if (request.expires.getTime() <= Date.now()) return { status: "expired" };
  const { businessName, name, email } = request;
  if ((await findAccountState(email, db)) !== "none") {
    // This very link may have created the account since it was read above.
    const again = await findSignUpRequest(hash, db);
    return again?.consumedAt
      ? { status: "used" }
      : { status: "has-account", email };
  }
  return { status: "valid", businessName, name, email };
}

export type SignUpResult =
  | { status: "created"; cookies: AuthCookie[] }
  | { status: "expired" | "used" | "has-account" | "failed" };

/**
 * Uses a link: creates the workspace and a session for its Admin. A failure
 * creates nothing and leaves the link usable.
 */
export async function redeemSignUpLink(
  token: unknown,
  currentSessionToken?: string,
  client?: IdentityDb,
): Promise<SignUpResult> {
  try {
    const db = identityDb(client);
    const link = await inspectSignUpLink(token, db);
    if (link.status !== "valid") return { status: link.status };

    const { session, cookie } = newSession(currentSessionToken);
    try {
      await completeSignUp(hashOf(token as string), session, db);
    } catch (error) {
      // This link, or another for the same address, may have won meanwhile.
      const now = await inspectSignUpLink(token, db);
      if (now.status !== "valid") return { status: now.status };
      throw error;
    }
    return { status: "created", cookies: [cookie] };
  } catch (error) {
    logFailure("sign-up-failed", error);
    return { status: "failed" };
  }
}
