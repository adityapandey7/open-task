// What My profile shows of someone's own number and choice, with the times
// already worded (S40 mockup). Plain strings and booleans, so it can cross to
// the browser.
import { consentMoment } from "@/lib/profile";
import type { PendingEmail } from "@/server/auth/details";
import type { OwnProfile } from "@/server/auth/profile";

export interface ProfileView {
  /** "+91 98765 43210", or null when no number is stored. */
  phone: string | null;
  on: boolean;
  /** "Tue 8 Dec 2026, 4:12 pm", when WhatsApp was last turned on. */
  onAt: string | null;
  /** When it was last turned off. */
  offAt: string | null;
  /** WhatsApp is on, but the text that says replies are read was not reviewed yet (E10 S88). */
  needsReview: boolean;
}

/** What the Privacy section shows of the accepted notice (S92). */
export interface PrivacyView {
  /** The newest notice version accepted; null if none (not reachable past the gate). */
  noticeVersion: number | null;
  /** "Tue 8 Dec 2026, 4:12 pm" */
  acceptedAt: string | null;
  /** Queued WhatsApp messages a withdrawal would cancel, when the page loaded. */
  queued: number;
}

/** A new email address that waits to be confirmed (E11 S142). */
export interface PendingView {
  email: string;
  /** "Thu 24 Dec 2026, 4:12 pm", when the link stops working. */
  until: string;
  /** The email with the link was not sent. */
  failed: boolean;
}

export const toPendingView = (pending: PendingEmail): PendingView => ({
  email: pending.email,
  until: consentMoment(pending.expires),
  failed: pending.emailFailed,
});

export function toView(profile: OwnProfile): ProfileView {
  return {
    phone: profile.phoneDisplay,
    on: profile.whatsappOn,
    onAt: profile.optInAt && consentMoment(profile.optInAt),
    offAt: profile.optOutAt && consentMoment(profile.optOutAt),
    needsReview: profile.needsReview,
  };
}
