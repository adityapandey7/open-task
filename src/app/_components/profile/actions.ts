"use server";

// What My profile asks of the server (S40), for staff and for the portal. The
// person is read here from the session and nothing in the call names a user, so
// there is no way to save for someone else. `screen` is the membership the page
// was rendered for: if the browser has since signed in as someone else, nothing
// is saved in their name.
import { requireActor } from "@/server/auth/session";
import {
  saveOwnProfile,
  setOwnWhatsApp,
  type SaveOutcome,
} from "@/server/auth/profile";
import { logFailure } from "@/server/log";
import { toView, type ProfileView } from "./view";

export type SaveResult =
  /** `skipped`: queued WhatsApp messages this save cancelled (a withdrawal). */
  | { status: "ok"; view: ProfileView; skipped: number }
  | { status: "invalid"; error: string }
  | { status: "needphone"; error: string }
  | { status: "stale" }
  | { status: "failed" };

export async function saveProfile(
  screen: unknown,
  phone: unknown,
  whatsapp: unknown,
): Promise<SaveResult> {
  const actor = await requireActor();
  if (screen !== actor.membershipId) return { status: "stale" };
  let outcome: SaveOutcome | null;
  try {
    outcome = await saveOwnProfile(actor, {
      phone,
      whatsapp,
      // A client user is not shown the staff text, so their Save reviews nothing.
      staff: actor.role !== "CLIENT",
    });
  } catch (error) {
    logFailure("profile-save-failed", error);
    return { status: "failed" };
  }
  if (!outcome) return { status: "failed" };
  if (outcome.status === "ok") {
    return {
      status: "ok",
      view: toView(outcome.profile),
      skipped: outcome.skipped,
    };
  }
  return outcome;
}

/**
 * The Privacy switch (S92): WhatsApp on or off for the number already stored.
 * Turning it off writes a consent record and cancels queued messages in the same
 * transaction as the change.
 */
export async function setWhatsAppConsent(
  screen: unknown,
  on: unknown,
): Promise<SaveResult> {
  const actor = await requireActor();
  if (screen !== actor.membershipId) return { status: "stale" };
  let outcome: SaveOutcome | null;
  try {
    outcome = await setOwnWhatsApp(actor, on);
  } catch (error) {
    logFailure("whatsapp-consent-save-failed", error);
    return { status: "failed" };
  }
  if (!outcome) return { status: "failed" };
  if (outcome.status === "ok") {
    return {
      status: "ok",
      view: toView(outcome.profile),
      skipped: outcome.skipped,
    };
  }
  return outcome;
}
