// The signed-in person's own notification choices (E07 S59). Like My Work and
// the inbox there is no policy action: nothing here takes a person's id, so only
// the viewer's own choices are ever read or changed, and a client user has none.
// No Next.js imports.
import {
  overridesOf,
  parseChoices,
  resolveChoices,
  type Choices,
} from "../../lib/notification-prefs";
import { forWorkspace } from "../data";
import type { Db, WorkActor } from "./actor";

/** Notification choices are staff only. */
const mayHave = (actor: WorkActor) => actor.role !== "CLIENT";

/** Every event and channel as they now apply; null for a client user. */
export async function getOwnPreferences(
  actor: WorkActor,
  db?: Db,
): Promise<Choices | null> {
  if (!mayHave(actor)) return null;
  const rows = await forWorkspace(actor, db).notificationPreferences.listFor([
    actor.membershipId,
  ]);
  return resolveChoices(rows);
}

export type SavePreferencesOutcome =
  | { status: "ok"; choices: Choices }
  /** Not a whole set of choices; nothing was saved. */
  | { status: "invalid" };

/** Saves all of the viewer's choices at once; null for a client user. */
export async function saveOwnPreferences(
  actor: WorkActor,
  input: unknown,
  db?: Db,
): Promise<SavePreferencesOutcome | null> {
  if (!mayHave(actor)) return null;
  const choices = parseChoices(input);
  if (!choices) return { status: "invalid" };
  await forWorkspace(actor, db).transaction(async (tx) => {
    // Two saves at once would otherwise mix: each waits its turn.
    await tx.members.hold(actor.membershipId);
    await tx.notificationPreferences.replace(
      actor.membershipId,
      overridesOf(choices),
    );
  });
  return { status: "ok", choices };
}
