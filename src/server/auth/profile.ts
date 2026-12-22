// A person's own phone number and WhatsApp choice (S40). Only the signed-in
// person is ever read or changed: nothing here takes a user id from a caller,
// and what is returned is the person's own, never a colleague's. No Next.js
// imports.
import { formatPhone, parsePhone, PHONE_ERROR } from "../../lib/phone";
import { mayReadReplies, mayWhatsApp, type WhatsAppConsent } from "../../lib/whatsapp-consent";
import {
  findOwnConsent,
  identityDb,
  updateOwnConsent,
  type Actor,
  type IdentityDb,
} from "../identity";

export interface OwnProfile {
  /** E.164, or null. */
  phone: string | null;
  /** "+91 98765 43210" */
  phoneDisplay: string | null;
  /** Whether WhatsApp is on: a number and an opt-in nobody has since withdrawn. */
  whatsappOn: boolean;
  /** When it was last turned on, and when it was last turned off. */
  optInAt: Date | null;
  optOutAt: Date | null;
  /** WhatsApp is on but the text that says replies are read was not reviewed yet (E10 S88). */
  needsReview: boolean;
}

export function toProfile(consent: WhatsAppConsent): OwnProfile {
  return {
    phone: consent.phone,
    phoneDisplay: consent.phone === null ? null : formatPhone(consent.phone),
    whatsappOn: mayWhatsApp(consent),
    needsReview: mayWhatsApp(consent) && !mayReadReplies(consent),
    optInAt: consent.whatsappOptInAt,
    optOutAt: consent.whatsappOptOutAt,
  };
}

/** The signed-in person's own profile; null if their user record is gone. */
export async function getOwnProfile(
  actor: Pick<Actor, "userId">,
  client?: IdentityDb,
): Promise<OwnProfile | null> {
  const consent = await findOwnConsent(actor.userId, identityDb(client));
  return consent && toProfile(consent);
}

export type SaveOutcome =
  /** `skipped`: queued WhatsApp messages cancelled because this save withdrew consent. */
  | { status: "ok"; profile: OwnProfile; skipped: number }
  /** The number cannot be used; nothing was saved. */
  | { status: "invalid"; error: string }
  /** WhatsApp was asked for without a number; nothing was saved. */
  | { status: "needphone"; error: string };

export const NEED_PHONE =
  "Add your phone number to turn on WhatsApp. Nothing was saved.";

/**
 * Saves the number and the choice together. The consent time is set here, on
 * the server, when this save turns WhatsApp on (and the opt-out time when it
 * turns it off, which clearing the number also does). A new number with WhatsApp
 * still on counts as a new agreement, as the consent is for that number.
 */
export async function saveOwnProfile(
  actor: Pick<Actor, "userId">,
  input: {
    phone: unknown;
    whatsapp: unknown;
    /** Staff see the text that says replies are read; a Save counts as reading it (E10 S88). */
    staff?: boolean;
  },
  client?: IdentityDb,
  now: Date = new Date(),
): Promise<SaveOutcome | null> {
  const parsed = parsePhone(input.phone);
  if (parsed.status === "invalid" || typeof input.whatsapp !== "boolean") {
    return { status: "invalid", error: PHONE_ERROR };
  }
  const phone = parsed.status === "ok" ? parsed.phone : null;
  const saved = await updateOwnConsent(
    actor.userId,
    (
      current,
    ): { write: WhatsAppConsent | null; outcome: SaveOutcome } => {
      const wasOn = mayWhatsApp(current);
      // Clearing the number of someone who has WhatsApp on removes it and turns
      // WhatsApp off, as the form says, though the box is still ticked. Asking
      // for WhatsApp with no number otherwise is refused.
      if (input.whatsapp && phone === null && !wasOn) {
        return {
          write: null,
          outcome: { status: "needphone", error: NEED_PHONE },
        };
      }
      const wantOn = input.whatsapp === true && phone !== null;
      const write: WhatsAppConsent = {
        phone,
        whatsappOptInAt: current.whatsappOptInAt,
        whatsappOptOutAt: current.whatsappOptOutAt,
        whatsappRepliesReviewedAt: current.whatsappRepliesReviewedAt ?? null,
      };
      if (wantOn && (!wasOn || current.phone !== phone)) {
        write.whatsappOptInAt = now;
      } else if (wasOn && !wantOn) {
        write.whatsappOptOutAt = now;
      }
      // Saving with WhatsApp on is reading the text; a change of number or a
      // new opt-in is a new agreement under it.
      if (wantOn && input.staff === true) write.whatsappRepliesReviewedAt = now;
      return {
        write,
        outcome: { status: "ok", profile: toProfile(write), skipped: 0 },
      };
    },
    identityDb(client),
  );
  if (!saved) return null;
  const { outcome, skipped } = saved;
  return outcome.status === "ok" ? { ...outcome, skipped } : outcome;
}

/**
 * Turns WhatsApp on or off for the number already stored (the Privacy switch).
 * Turning it on without a number is refused as on the form; nothing is saved.
 */
export async function setOwnWhatsApp(
  actor: Pick<Actor, "userId">,
  on: unknown,
  client?: IdentityDb,
  now: Date = new Date(),
): Promise<SaveOutcome | null> {
  if (typeof on !== "boolean") {
    return { status: "invalid", error: PHONE_ERROR };
  }
  const stored = await findOwnConsent(actor.userId, identityDb(client));
  if (!stored) return null;
  return saveOwnProfile(
    actor,
    { phone: stored.phone ?? "", whatsapp: on },
    client,
    now,
  );
}
