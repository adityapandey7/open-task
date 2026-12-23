// Correcting a name or an email address (E11 S142): people their own, an Admin
// that of a team member. Every function takes a membership of the actor's own
// workspace, never a user id, and checks the actor itself. A new address counts
// only once the link sent to it is used. No Next.js imports.
//
// These links are not sign-in, sign-up or invitation tokens: they live in their own
// table and are hashed with their own prefix, so no kind works as another.
import { createHash, randomBytes } from "node:crypto";
import {
  addressInUseEmail,
  addressWarningEmail,
  checkNewAddress,
  confirmAddressEmail,
  EMAIL_CHANGE_HOURS,
  SAME_ADDRESS,
  TOO_MANY_CHANGES,
} from "../../lib/email-change";
import { checkPersonName } from "../../lib/sign-up";
import { sendEmail } from "../email";
import {
  cancelEmailChange,
  completeEmailChange,
  correctPersonName,
  findEmailChange,
  identityDb,
  listPendingEmails,
  markEmailChangeFailed,
  openEmailChange,
  type Actor,
  type CancelChangeOutcome,
  type DetailsRefusal,
  type IdentityDb,
  type PendingEmail,
} from "../identity";
import { logFailure } from "../log";
import { can } from "../policy/permissions";
import { appOrigin, authSecret } from "./config";
import { mayChangeEmail } from "./limits";

export type { PendingEmail };

export const CONFIRM_EMAIL_PATH = "/confirm-email";

const TOKEN = /^[0-9a-f]{64}$/;
const FORBIDDEN = { status: "forbidden" } as const;

const hashOf = (token: string) =>
  createHash("sha256").update(`email-change:${token}${authSecret()}`).digest("hex");

const mayCorrect = (actor: Actor, membershipId: unknown): membershipId is string =>
  typeof membershipId === "string" &&
  (membershipId === actor.membershipId || can(actor, "users.manage"));

export type NameResult =
  | DetailsRefusal
  | { status: "ok"; name: string }
  | { status: "invalid"; error: string };

/** Saves a name at once. */
export async function correctName(
  actor: Actor,
  membershipId: unknown,
  typed: unknown,
  client?: IdentityDb,
): Promise<NameResult> {
  if (!mayCorrect(actor, membershipId)) return FORBIDDEN;
  const check = checkPersonName(typed);
  if (check.status === "malformed") throw new TypeError("Not a name.");
  if (check.status === "invalid") return check;
  return correctPersonName(actor, membershipId, check.name, identityDb(client));
}

export type EmailResult =
  | DetailsRefusal
  /** `not-sent`: it waits all the same, and Send again tries once more. */
  | { status: "sent" | "not-sent"; email: string }
  | { status: "invalid"; error: string }
  /** Send again: nothing waits any more. */
  | { status: "gone" };

/** Whether an email went out. Never throws; failures are logged by code only. */
async function send(mail: { to: string; subject: string; body: string }, db: IdentityDb) {
  try {
    // Without a workspace, like sign-in emails: deleted after a week, link and all.
    return (await sendEmail(mail, { db })).status !== "FAILED";
  } catch (error) {
    logFailure("email-change-not-sent", error);
    return false;
  }
}

/**
 * Sends a link to a new address, and a warning to the one they have. The answer
 * is the same whether or not the new address has an account elsewhere; only the
 * email to it differs.
 */
export async function changeEmail(
  actor: Actor,
  membershipId: unknown,
  typed: unknown,
  { again = false }: { again?: boolean } = {},
  client?: IdentityDb,
): Promise<EmailResult> {
  if (!mayCorrect(actor, membershipId)) return FORBIDDEN;
  const check = checkNewAddress(typed);
  if (check.status === "invalid") return check;
  const { email } = check;
  const own = membershipId === actor.membershipId;
  if (own && email === actor.email) return { status: "invalid", error: SAME_ADDRESS };
  const db = identityDb(client);
  if (!(await mayChangeEmail(membershipId, email, db))) {
    return { status: "invalid", error: TOO_MANY_CHANGES };
  }

  const token = randomBytes(32).toString("hex");
  const tokenHash = hashOf(token);
  const origin = appOrigin();
  const opened = await openEmailChange(
    actor,
    membershipId,
    { email, tokenHash, expires: new Date(Date.now() + EMAIL_CHANGE_HOURS * 60 * 60 * 1000) },
    db,
  );
  if (opened.status === "same") {
    return { status: "invalid", error: own ? SAME_ADDRESS : "This is already their email address." };
  }
  if (opened.status === "taken") {
    return { status: "invalid", error: `${opened.name} already uses this address.` };
  }
  if (opened.status !== "ok") return opened;

  const asked = { businessName: opened.businessName, byAdmin: !own };
  const link = new URL(CONFIRM_EMAIL_PATH, origin);
  link.searchParams.set("token", token);
  const sent = await send(
    {
      to: email,
      ...(opened.inUse ? addressInUseEmail(asked) : confirmAddressEmail(asked, link.toString())),
    },
    db,
  );
  if (!sent) await markEmailChangeFailed(tokenHash, db);
  // Sending again asks for nothing new.
  if (!again) {
    const signIn = new URL("/sign-in", origin).toString();
    await send({ to: opened.currentEmail, ...addressWarningEmail(asked, signIn) }, db);
  }
  return { status: sent ? "sent" : "not-sent", email };
}

/** A new link to the address that waits; the earlier one stops working. */
export async function resendEmailChange(
  actor: Actor,
  membershipId: unknown,
  client?: IdentityDb,
): Promise<EmailResult> {
  if (!mayCorrect(actor, membershipId)) return FORBIDDEN;
  const db = identityDb(client);
  const [waiting] = await listPendingEmails(actor.workspaceId, membershipId, db);
  if (!waiting) return { status: "gone" };
  // If the first email did not go, the warning may not have gone either.
  return changeEmail(actor, membershipId, waiting.email, { again: !waiting.emailFailed }, db);
}

/** Keeps the address they have. */
export async function keepEmail(
  actor: Actor,
  membershipId: unknown,
  client?: IdentityDb,
): Promise<CancelChangeOutcome> {
  if (!mayCorrect(actor, membershipId)) return FORBIDDEN;
  return cancelEmailChange(actor, membershipId, identityDb(client));
}

/** The new address of the signed-in person that waits, or null. */
export async function getOwnPendingEmail(
  actor: Actor,
  client?: IdentityDb,
): Promise<PendingEmail | null> {
  const [waiting] = await listPendingEmails(
    actor.workspaceId,
    actor.membershipId,
    identityDb(client),
  );
  return waiting ?? null;
}

export type DetailsResult =
  | DetailsRefusal
  | { status: "invalid"; field: "name" | "email"; error: string }
  | {
      status: "ok";
      name: string;
      /** The link to a new address, if one was entered. */
      link: { status: "sent" | "not-sent"; email: string } | null;
    };

/**
 * The People dialog: both fields together. Nothing is saved while one of them
 * cannot be used.
 */
export async function correctDetails(
  actor: Actor,
  membershipId: unknown,
  typed: { name: unknown; email: unknown; /** As the dialog showed it. */ shownEmail: unknown },
  client?: IdentityDb,
): Promise<DetailsResult> {
  if (!can(actor, "users.manage")) return FORBIDDEN;
  const name = checkPersonName(typed.name);
  if (name.status === "malformed") throw new TypeError("Not a name.");
  if (name.status === "invalid") {
    // The shared text speaks to the person themself.
    const error = name.error === "Enter your name." ? "Enter a name." : name.error;
    return { status: "invalid", field: "name", error };
  }
  const email = checkNewAddress(typed.email);
  if (email.status === "invalid") {
    const error = email.error === "Enter your email address." ? "Enter an email address." : email.error;
    return { status: "invalid", field: "email", error };
  }
  let link = null;
  if (email.email !== typed.shownEmail) {
    const changed = await changeEmail(actor, membershipId, email.email, {}, client);
    if (changed.status === "invalid") return { ...changed, field: "email" };
    if (changed.status === "gone") return { status: "not-found" };
    if (!("email" in changed)) return changed;
    link = changed;
  }
  const saved = await correctName(actor, membershipId, name.name, client);
  if (saved.status === "invalid") return { ...saved, field: "name" };
  return saved.status === "ok" ? { status: "ok", name: saved.name, link } : saved;
}

export type EmailLinkState =
  | { status: "valid"; email: string; businessName: string }
  /** Too old, or matching nothing. */
  | { status: "expired" }
  | { status: "used" }
  /** Replaced by a newer link or cancelled, or the person may no longer sign in. */
  | { status: "cancelled" }
  /** Somebody else has an account with it by now. */
  | { status: "in-use"; email: string };

/** Reads a link without using it. */
export async function inspectEmailLink(
  token: unknown,
  client?: IdentityDb,
): Promise<EmailLinkState> {
  if (typeof token !== "string" || !TOKEN.test(token)) return { status: "expired" };
  const change = await findEmailChange(hashOf(token), identityDb(client));
  if (!change) return { status: "expired" };
  const { email, businessName } = change;
  if (change.consumedAt) return { status: "used" };
  if (change.cancelledAt || !change.active || businessName === null) {
    return { status: "cancelled" };
  }
  if (change.expires.getTime() <= Date.now()) return { status: "expired" };
  if (change.inUse) return { status: "in-use", email };
  return { status: "valid", email, businessName };
}

export type EmailLinkResult =
  | { status: "changed"; email: string }
  | Exclude<EmailLinkState, { status: "valid" }>
  | { status: "failed" };

/** Uses a link. A failure changes nothing and leaves it usable. */
export async function redeemEmailLink(
  token: unknown,
  client?: IdentityDb,
): Promise<EmailLinkResult> {
  try {
    const db = identityDb(client);
    const link = await inspectEmailLink(token, db);
    if (link.status !== "valid") return link;
    try {
      await completeEmailChange(hashOf(token as string), db);
    } catch (error) {
      // Used, cancelled, or the address taken between the check and the attempt.
      const now = await inspectEmailLink(token, db);
      if (now.status !== "valid") return now;
      throw error;
    }
    return { status: "changed", email: link.email };
  } catch (error) {
    logFailure("email-change-failed", error);
    return { status: "failed" };
  }
}
