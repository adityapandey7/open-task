"use server";

// What the Notifications panel on My profile asks of the server (S59). The
// person is read from the session and nothing in the call names anyone else.
// `screen` is the membership the page was rendered for: if the browser has since
// signed in as someone else, nothing is saved in their name.
import type { Choices } from "@/lib/notification-prefs";
import { requireActor } from "@/server/auth/session";
import { logFailure } from "@/server/log";
import { saveOwnPreferences } from "@/server/work/notification-preferences";

export type SavePreferencesResult =
  | { status: "ok"; choices: Choices }
  | { status: "stale" }
  | { status: "failed" };

export async function saveNotificationChoices(
  screen: unknown,
  choices: unknown,
): Promise<SavePreferencesResult> {
  const actor = await requireActor();
  if (screen !== actor.membershipId) return { status: "stale" };
  try {
    const outcome = await saveOwnPreferences(actor, choices);
    return outcome?.status === "ok" ? outcome : { status: "failed" };
  } catch (error) {
    logFailure("notification-preferences-save-failed", error);
    return { status: "failed" };
  }
}
