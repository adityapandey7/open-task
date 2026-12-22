// The Terms of use (E01 S102): their version, their text, and the check of the
// box on the sign-up form. Pure: shared by the form, the server and the page.
//
// The text is a labelled PLACEHOLDER, like the privacy notice. It must be
// replaced, by the owner and with legal input, before launch; changing the
// wording means raising TERMS_VERSION.
import type { NoticeSection } from "./privacy-notice";

export const TERMS_VERSION = 1;

/** The day this version took effect (a calendar date, not an instant). */
export const TERMS_EFFECTIVE = "2026-12-22";

/** Where the Terms can be read without signing in. */
export const TERMS_PATH = "/terms";

export const TERMS_SECTIONS: NoticeSection[] = [
  {
    heading: "Who agrees",
    body: "The person who creates the workspace agrees for their business. People they invite use the workspace under that agreement.",
  },
  {
    heading: "Your content",
    body: "Your business owns what it puts in the workspace. We use it only to run the service for you.",
  },
  {
    heading: "Fair use",
    body: "Do not use the service to break the law, to send unwanted messages, or to upload files you have no right to share.",
  },
  {
    heading: "Ending",
    body: "An Admin can export everything in the workspace at any time.",
  },
];

export const TERMS_MISSING = "Tick the box to agree to the Terms of use.";
export const TERMS_CHANGED =
  "The Terms of use were updated. Read them, then tick the box again.";

/**
 * What to say about the box, or undefined if it was ticked for the Terms in
 * force. `accepted` is the version the form was showing, as the box sends it,
 * or anything else a caller made up.
 */
export function termsError(
  accepted: unknown,
  current: number = TERMS_VERSION,
): string | undefined {
  if (accepted === String(current)) return undefined;
  return typeof accepted === "string" && /^[1-9]\d{0,5}$/.test(accepted)
    ? TERMS_CHANGED
    : TERMS_MISSING;
}
