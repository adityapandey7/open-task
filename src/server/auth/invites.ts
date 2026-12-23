// Invitation links: making, sending, reading and using them. No Next.js imports.
// These are not Auth.js or sign-up tokens: they live in their own table, so no
// kind works as another.
import { createHash, randomBytes } from "node:crypto";
import { INVITE_LIFETIME_DAYS, withArticle } from "../../lib/invite";
import { PRIVACY_NOTICE_PATH } from "../../lib/privacy-notice";
import { checkPersonName } from "../../lib/sign-up";
import { WORKSPACE_TZ } from "../../lib/work-day";
import { forWorkspace, type Role } from "../data";
import { sendEmail } from "../email";
import {
  completeInvitation,
  findAccountState,
  findInvitation,
  findPendingInvitations,
  identityDb,
  type IdentityDb,
} from "../identity";
import { logFailure } from "../log";
import { ROLE_LABELS } from "../policy/areas";
import { appOrigin, authSecret } from "./config";
import type { AuthCookie } from "./links";
import { newSession } from "./new-session";

export const INVITE_PATH = "/invite";

const TOKEN = /^[0-9a-f]{64}$/;

const hashOf = (token: string) =>
  createHash("sha256")
    .update(`invite:${token}${authSecret()}`)
    .digest("hex");

/** A fresh link token and the only form of it that is stored. */
export function newInviteToken() {
  const token = randomBytes(32).toString("hex");
  return { token, tokenHash: hashOf(token) };
}

export const inviteExpiry = () =>
  new Date(Date.now() + INVITE_LIFETIME_DAYS * 24 * 60 * 60 * 1000);

export interface InvitationMail {
  to: string;
  workspaceId: string;
  businessName: string;
  inviter: { name: string | null; email: string };
  role: Role;
  /** The company of a client invitation (role CLIENT). */
  clientName?: string | null;
  token: string;
  /** Set when an existing expiry is kept, to give the date instead of "7 days". */
  keptExpiry?: Date;
}

/** An expiry (an instant) as its local day, "16 December". */
const longDate = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "long",
  timeZone: WORKSPACE_TZ,
});

/** Someone else entered this address, so the email says where the notice is (S144). */
const noticeLine = () =>
  `How your data is used: ${new URL(PRIVACY_NOTICE_PATH, appOrigin())}`;

function message(mail: InvitationMail, hasAccount: boolean) {
  const { inviter, businessName } = mail;
  const who = inviter.name ?? inviter.email;
  const whoAt = inviter.name ? `${inviter.name} (${inviter.email})` : who;
  // One workspace per address. Only the mailbox owner learns that.
  if (hasAccount) {
    return {
      subject: "You could not be added to another Open Task workspace",
      body: [
        `${whoAt} tried to invite you to ${businessName}.`,
        "Each email address belongs to one workspace, and this one is already in use, so nothing has changed.",
        "To join, ask them to invite a different email address.",
      ].join("\n\n"),
    };
  }
  const url = new URL(INVITE_PATH, appOrigin());
  url.searchParams.set("token", mail.token);
  const expiry = mail.keptExpiry
    ? `on ${longDate.format(mail.keptExpiry)}`
    : `in ${INVITE_LIFETIME_DAYS} days`;
  if (mail.role === "CLIENT" && mail.clientName) {
    // A client sees staff by name only.
    const as = `as a client of ${mail.clientName}`;
    const by = inviter.name ?? "Someone";
    return {
      subject: `${by} invited you to ${businessName} ${as}`,
      body: [
        `${by} invited you to ${businessName} ${as}.`,
        `You will see only the work ${businessName} shares with you.`,
        "Open this link to join:",
        url.toString(),
        `The link works once and expires ${expiry}.`,
        "Not expecting this? You can ignore this email.",
        noticeLine(),
      ].join("\n\n"),
    };
  }
  return {
    subject: `${who} invited you to ${businessName} on Open Task`,
    body: [
      `${whoAt} invited you to join ${businessName} as ${withArticle(ROLE_LABELS[mail.role])}.`,
      "Open this link to join:",
      url.toString(),
      `The link works once and expires ${expiry}.`,
      "Not expecting this? You can ignore this email.",
      noticeLine(),
    ].join("\n\n"),
  };
}

/** Whether the email went. Never throws; failures are logged by code only. */
export async function sendInvitation(
  mail: InvitationMail,
  client?: IdentityDb,
): Promise<boolean> {
  try {
    const db = identityDb(client);
    const hasAccount = (await findAccountState(mail.to, db)) !== "none";
    const { status } = await sendEmail(
      {
        to: mail.to,
        workspaceId: mail.workspaceId,
        ...message(mail, hasAccount),
      },
      { db },
    );
    return status !== "FAILED";
  } catch (error) {
    logFailure("invite-not-sent", error);
    return false;
  }
}

/**
 * For someone who asks to sign in while still only invited: each pending
 * invitation gets a new link, with the expiry it already had. Of two requests
 * at once, the one whose link was replaced sends nothing: only the newest link
 * works, and whoever made it sends it (S104).
 */
export async function resendPendingInvitations(
  email: string,
  client?: IdentityDb,
): Promise<void> {
  const db = identityDb(client);
  const pending = await findPendingInvitations(email, db);
  if (pending.length === 0) return;
  if ((await findAccountState(email, db)) !== "none") return;
  for (const invitation of pending) {
    const { id, workspaceId, invitedById, expires } = invitation;
    const { invitations } = forWorkspace({ workspaceId }, db);
    const { token, tokenHash } = newInviteToken();
    const renewed = await invitations.replaceLink(id, {
      from: invitation.tokenHash,
      to: tokenHash,
      invitedById,
    });
    if (!renewed) continue;
    // Replaced again already: that link's own email is on its way.
    if (!(await invitations.hasLink(id, tokenHash))) continue;
    const sent = await sendInvitation(
      {
        to: email,
        workspaceId,
        businessName: invitation.businessName,
        inviter: invitation.inviter,
        role: invitation.role,
        clientName: invitation.clientName,
        token,
        keptExpiry: expires,
      },
      db,
    );
    if (!sent) await invitations.setEmailFailed(id, true);
  }
}

export type InviteLinkState =
  | {
      status: "valid";
      email: string;
      businessName: string;
      inviterName: string;
      role: Role;
      /** The company a client invitation is for. */
      clientName: string | null;
    }
  /** Expired, cancelled, replaced or matching nothing: all look alike. */
  | { status: "expired" }
  /** `client`: set for a client invitation only. */
  | { status: "used"; client?: true }
  | { status: "has-account"; email: string; client?: true };

/** Reads a link without using it. */
export async function inspectInviteLink(
  token: unknown,
  client?: IdentityDb,
): Promise<InviteLinkState> {
  if (typeof token !== "string" || !TOKEN.test(token)) {
    return { status: "expired" };
  }
  const db = identityDb(client);
  const hash = hashOf(token);
  const invitation = await findInvitation(hash, db);
  if (!invitation) return { status: "expired" };
  // The wording of the refusal follows the kind of invitation, for its holder.
  const clientFlag = invitation.role === "CLIENT" ? { client: true as const } : {};
  if (invitation.acceptedAt) return { status: "used", ...clientFlag };
  if (invitation.expires.getTime() <= Date.now()) return { status: "expired" };
  const { email, role, businessName, inviter, clientName } = invitation;
  if ((await findAccountState(email, db)) !== "none") {
    // This very link may have created the account since it was read above.
    const again = await findInvitation(hash, db);
    return again?.acceptedAt
      ? { status: "used", ...clientFlag }
      : { status: "has-account", email, ...clientFlag };
  }
  return {
    status: "valid",
    email,
    role,
    clientName,
    businessName,
    inviterName: inviter.name ?? (role === "CLIENT" ? "Someone" : inviter.email),
  };
}

export type InviteResult =
  | { status: "joined"; cookies: AuthCookie[]; role: Role }
  | { status: "invalid"; error: string }
  | { status: "expired" | "used" | "has-account" | "failed" };

/**
 * Uses a link: creates the account with the invited role and a session for it.
 * A failure creates nothing and leaves the link usable.
 */
export async function redeemInviteLink(
  token: unknown,
  typedName: unknown,
  currentSessionToken?: string,
  client?: IdentityDb,
): Promise<InviteResult> {
  try {
    const db = identityDb(client);
    const link = await inspectInviteLink(token, db);
    if (link.status !== "valid") return { status: link.status };
    const check = checkPersonName(typedName);
    if (check.status === "invalid") {
      return { status: "invalid", error: check.error };
    }
    if (check.status !== "ok") return { status: "failed" };

    const { session, cookie } = newSession(currentSessionToken);
    try {
      await completeInvitation(hashOf(token as string), check.name, session, db);
    } catch (error) {
      // Cancelled, used, or the address taken between the check and the attempt.
      const now = await inspectInviteLink(token, db);
      if (now.status !== "valid") return { status: now.status };
      throw error;
    }
    return { status: "joined", cookies: [cookie], role: link.role };
  } catch (error) {
    logFailure("invite-accept-failed", error);
    return { status: "failed" };
  }
}
