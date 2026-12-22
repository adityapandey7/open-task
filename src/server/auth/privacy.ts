// The privacy notice and a person's consent records (E11 S92). Only the
// signed-in person is ever read or recorded for: every function takes the actor's
// own user id, and nothing in a request can name another. No Next.js imports.
import {
  isCurrentVersion,
  needsNotice,
  PRIVACY_NOTICE_VERSION,
} from "../../lib/privacy-notice";
import {
  countQueuedWhatsApp,
  findNoticeAcceptance,
  identityDb,
  recordNoticeAcceptance,
  type Actor,
  type IdentityDb,
  type NoticeAcceptance,
} from "../identity";

/** Whether this person must accept the notice before anything else. */
export async function noticeRequired(
  actor: Pick<Actor, "userId">,
  current: number = PRIVACY_NOTICE_VERSION,
  client?: IdentityDb,
): Promise<boolean> {
  const accepted = await findNoticeAcceptance(actor.userId, identityDb(client));
  return needsNotice(accepted?.version, current);
}

export interface OwnPrivacy {
  /** The newest notice version this person accepted, and when; null if none. */
  accepted: NoticeAcceptance | null;
  /** Queued WhatsApp messages that withdrawing consent would cancel. */
  queued: number;
}

export async function getOwnPrivacy(
  actor: Pick<Actor, "userId">,
  client?: IdentityDb,
): Promise<OwnPrivacy> {
  const db = identityDb(client);
  const [accepted, queued] = await Promise.all([
    findNoticeAcceptance(actor.userId, db),
    countQueuedWhatsApp(actor.userId, db),
  ]);
  return { accepted, queued };
}

export type AcceptOutcome =
  /** Recorded now, or already on record: either way they may continue. */
  | { status: "ok" }
  /** The page showed another version than the one in force; nothing was recorded. */
  | { status: "stale" };

/**
 * Records that the signed-in person accepted `version`, with the time. Only the
 * version in force can be accepted, so a page left open across a new version
 * records nothing and asks again.
 */
export async function acceptPrivacyNotice(
  actor: Pick<Actor, "userId">,
  version: unknown,
  client?: IdentityDb,
  current: number = PRIVACY_NOTICE_VERSION,
): Promise<AcceptOutcome> {
  if (!isCurrentVersion(version, current)) return { status: "stale" };
  const outcome = await recordNoticeAcceptance(
    actor.userId,
    version,
    identityDb(client),
  );
  // A user who no longer exists records nothing and may not continue.
  if (outcome === "gone") throw new Error("No such user.");
  return { status: "ok" };
}
