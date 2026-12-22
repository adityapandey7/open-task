// The one rule for whether a person may be messaged on WhatsApp (S40). Pure.
// The sender (S41) calls it; nothing else decides.

export interface WhatsAppConsent {
  phone: string | null;
  whatsappOptInAt: Date | null;
  whatsappOptOutAt: Date | null;
  /**
   * When the person last saved with WhatsApp on under the text that says replies
   * are read (E10 S88). Null for anyone who opted in under the old text.
   */
  whatsappRepliesReviewedAt?: Date | null;
}

/**
 * True when this person's WhatsApp replies may be read (E10 S88): WhatsApp is on
 * AND they have reviewed the consent text that says replies are read. Anyone
 * else is treated like an unknown number. Reminders and alerts do not depend on it.
 */
export function mayReadReplies(user: Partial<WhatsAppConsent> | null | undefined): boolean {
  if (!mayWhatsApp(user)) return false;
  const reviewed = user!.whatsappRepliesReviewedAt;
  return reviewed instanceof Date && !Number.isNaN(reviewed.getTime());
}

/**
 * True only with a number and an opt-in that no opt-out has followed. An
 * opt-out at the very same instant counts as an opt-out. Missing or odd input
 * is a no.
 */
export function mayWhatsApp(user: Partial<WhatsAppConsent> | null | undefined): boolean {
  if (!user || typeof user.phone !== "string" || user.phone === "") return false;
  const optedIn = user.whatsappOptInAt;
  if (!(optedIn instanceof Date) || Number.isNaN(optedIn.getTime())) return false;
  const optedOut = user.whatsappOptOutAt;
  if (optedOut === null || optedOut === undefined) return true;
  if (!(optedOut instanceof Date) || Number.isNaN(optedOut.getTime())) return false;
  return optedOut.getTime() < optedIn.getTime();
}
