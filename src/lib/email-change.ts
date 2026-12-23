// The emails about a new email address (E11 S142), and what the forms check. Pure.
import { emailError, normalizeEmail } from "./email-address";

/** How long the link to a new address works. */
export const EMAIL_CHANGE_HOURS = 24;

export const SAME_ADDRESS = "This is already your email address.";
export const TOO_MANY_CHANGES =
  "You have asked for this several times. Please try again in an hour.";

export type AddressCheck =
  | { status: "ok"; email: string }
  | { status: "invalid"; error: string };

/** An address as it was typed, as it would be stored. */
export function checkNewAddress(value: unknown): AddressCheck {
  if (typeof value !== "string") return { status: "invalid", error: emailError("")! };
  const error = emailError(value);
  return error
    ? { status: "invalid", error }
    : { status: "ok", email: normalizeEmail(value) };
}

interface Asked {
  businessName: string;
  /** An Admin asked, for somebody else. */
  byAdmin: boolean;
}

const who = ({ businessName, byAdmin }: Asked) =>
  byAdmin ? `An Admin of ${businessName}` : "Someone, probably you,";

const IGNORE = "Did not ask for this? You can ignore this email.";

const CONFIRM = "Confirm your new Open Task email address";
const IN_USE = "This address already has an Open Task account";
/** Of the emails to a new address; an erasure finds them by it. */
export const EMAIL_CHANGE_SUBJECTS = [CONFIRM, IN_USE];

/** To the new address. */
export function confirmAddressEmail(asked: Asked, link: string) {
  return {
    subject: CONFIRM,
    body: [
      asked.byAdmin
        ? `${who(asked)} entered this email address for your account on Open Task. Open this link to confirm it:`
        : `${who(asked)} wants to sign in to ${asked.businessName} on Open Task with this email address. Open this link to confirm it:`,
      link,
      `The link works once and expires in ${EMAIL_CHANGE_HOURS} hours. Until then nothing changes.`,
      IGNORE,
    ].join("\n\n"),
  };
}

/** To the new address when it has an account: only its owner learns that. */
export function addressInUseEmail(asked: Asked) {
  return {
    subject: IN_USE,
    body: [
      `${who(asked)} wants to use this email address for another Open Task account. This address already has an account, and each address can have only one, so nothing was changed.`,
      IGNORE,
    ].join("\n\n"),
  };
}

/**
 * To the address they have now. It does not name the new one: this mailbox may be
 * somebody else's by now.
 */
export function addressWarningEmail(asked: Asked, signInUrl: string) {
  return {
    subject: "Your Open Task email address is about to change",
    body: [
      `${who(asked)} asked to change the email address you use for ${asked.businessName} on Open Task. When the new address is confirmed, you can no longer sign in with this one.`,
      asked.byAdmin
        ? "Is this not right? Sign in, open My profile and choose Keep my old address, and talk to the Admin."
        : "Was this not you? Sign in, open My profile and choose Keep my old address, and tell the Admin of your workspace.",
      signInUrl,
    ].join("\n\n"),
  };
}
