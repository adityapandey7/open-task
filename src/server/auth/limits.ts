// Limits on asking for emails (E01 S101). No Next.js imports. Every request is
// counted the same way whether or not the address is known, so a limit says
// nothing about who has an account.
import { createHmac } from "node:crypto";
import { normalizeEmail } from "../../lib/email-address";
import { callerNetwork, LIMITS, type LimitName } from "../../lib/rate-limits";
import { countHit, identityDb, type IdentityDb } from "../identity";
import { codedError, logFailure } from "../log";
import { authSecret } from "./config";

/** Counts a request for `subject`; false when that is over the limit. */
async function within(
  name: LimitName,
  subject: string,
  db: IdentityDb,
  now: Date,
): Promise<boolean> {
  const { max, windowMs } = LIMITS[name];
  // Keyed with the secret: a plain hash of an address can be guessed.
  const key = createHmac("sha256", authSecret())
    .update(`rate-limit:${name}:${subject}`)
    .digest("hex");
  const hits = await countHit(key, windowMs, now, db);
  // Logged once per window, without the subject.
  if (hits === max + 1) logFailure("rate-limited", codedError(name, "Over the limit."));
  return hits <= max;
}

export type LinkRequestVerdict =
  | "send"
  /** Over the address's own limit: answer as usual, send nothing. */
  | "skip"
  /** Too many from this network, or too many sign-ups: say it did not work. */
  | "refuse";

/** Whether a sign-in or sign-up email that was asked for should be sent. */
export async function checkLinkRequest(
  kind: "sign-in" | "sign-up",
  address: string,
  forwardedFor: string | null,
  client?: IdentityDb,
  now: Date = new Date(),
): Promise<LinkRequestVerdict> {
  const db = identityDb(client);
  const network = callerNetwork(forwardedFor, process.env.TRUSTED_PROXY_HOPS);
  if (network && !(await within("network", network, db, now))) return "refuse";
  // Before the total: one address asked for over and over must not use it up.
  const own = kind === "sign-in" ? "signInAddress" : "signUpAddress";
  if (!(await within(own, normalizeEmail(address), db, now))) return "skip";
  if (kind === "sign-up" && !(await within("signUpTotal", "", db, now))) return "refuse";
  return "send";
}

/** Whether a link may go to a new address for this person (E11 S142). */
export async function mayChangeEmail(
  membershipId: string,
  address: string,
  client?: IdentityDb,
  now: Date = new Date(),
): Promise<boolean> {
  const db = identityDb(client);
  return (
    (await within("emailChangePerson", membershipId, db, now)) &&
    (await within("emailChangeAddress", normalizeEmail(address), db, now))
  );
}

/**
 * Whether an invitation email may go out. Over a limit it is treated like an
 * email that could not be sent: the People page says so and offers Resend.
 */
export async function mayEmailInvitation(
  workspaceId: string,
  address: string,
  client?: IdentityDb,
  now: Date = new Date(),
): Promise<boolean> {
  try {
    const db = identityDb(client);
    return (
      (await within("inviteWorkspace", workspaceId, db, now)) &&
      (await within("inviteAddress", normalizeEmail(address), db, now))
    );
  } catch (error) {
    logFailure("invite-limit-failed", error);
    return false;
  }
}
