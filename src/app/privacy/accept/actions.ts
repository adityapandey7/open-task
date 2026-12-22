"use server";

// Accepting the privacy notice (S92). The person is read from the session; the
// call names no user, so there is no way to accept for someone else. This does
// not go through requireActor, which would send the person back here.
import { allowedNext } from "@/lib/privacy-notice";
import { PORTAL_PATH } from "@/server/auth/viewer";
import { acceptPrivacyNotice } from "@/server/auth/privacy";
import {
  currentNoticeVersion,
  getActor,
  SIGN_IN_REQUIRED_PATH,
} from "@/server/auth/session";
import { logFailure } from "@/server/log";
import { redirect } from "next/navigation";

export type AcceptResult =
  /** `next`: where to go now, a fixed address of ours. */
  | { status: "ok"; next: string }
  /** The page showed a version that is no longer the one in force. */
  | { status: "stale" }
  | { status: "failed" };

export async function acceptNotice(
  version: unknown,
  next?: unknown,
): Promise<AcceptResult> {
  const actor = await getActor();
  if (!actor) redirect(SIGN_IN_REQUIRED_PATH);
  try {
    const outcome = await acceptPrivacyNotice(
      actor,
      version,
      undefined,
      await currentNoticeVersion(),
    );
    if (outcome.status === "stale") return { status: "stale" };
  } catch (error) {
    logFailure("privacy-accept-failed", error);
    return { status: "failed" };
  }
  return {
    status: "ok",
    next: allowedNext(next) ?? (actor.role === "CLIENT" ? PORTAL_PATH : "/home"),
  };
}
