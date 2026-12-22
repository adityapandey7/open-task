// Shared by the sign-up form and the server, so both agree on what is accepted.
import { emailError, normalizeEmail } from "./email-address";
import { termsError } from "./terms";

export const NAME_MAX_LENGTH = 100;

export interface SignUpDetails {
  businessName: string;
  name: string;
  email: string;
}

/** The message to show under each field that needs one. */
export type SignUpErrors = Partial<SignUpDetails> & {
  /** Under the Terms box (S102). */
  terms?: string;
};

export type SignUpCheck =
  | { status: "ok"; details: SignUpDetails }
  | { status: "invalid"; errors: SignUpErrors }
  /** Something the form cannot produce, so there is no message for it. */
  | { status: "malformed" };

// Control characters, including NUL, which Postgres text cannot hold. A tab can
// be pasted into a text field, so it is let through.
export const CONTROL = /(?!\t)\p{Cc}/u;
// Control characters a paste can carry (soft line breaks, DEL): read as spaces.
export const PASTED = /[\v\f\u007f\u0085]/g;
// What shows nothing on screen, so a name made only of these is no name.
export const BLANK = /[\s\p{Default_Ignorable_Code_Point}]/gu;

function nameError(value: string, missing: string): string | undefined {
  if (value.replace(BLANK, "") === "") return missing;
  // Counted in characters, not UTF-16 units.
  if ([...value].length > NAME_MAX_LENGTH) {
    return `Use ${NAME_MAX_LENGTH} characters or fewer.`;
  }
}

export type NameCheck =
  | { status: "ok"; name: string }
  | { status: "invalid"; error: string }
  | { status: "malformed" };

/** A person's name on its own, by the same rules as at sign-up. */
export function checkPersonName(value: unknown): NameCheck {
  return checkName(value, "Enter your name.");
}

/** Any single name field; `missing` is the message for an empty one. */
export function checkName(value: unknown, missing: string): NameCheck {
  if (typeof value !== "string") return { status: "malformed" };
  const name = value.replace(PASTED, " ").trim();
  if (CONTROL.test(name) || !name.isWellFormed()) return { status: "malformed" };
  const error = nameError(name, missing);
  return error ? { status: "invalid", error } : { status: "ok", name };
}

/** Validates what was submitted; `ok` carries it trimmed and normalized. */
export function checkSignUp(input: unknown): SignUpCheck {
  const raw = (input ?? {}) as Partial<Record<keyof SignUpDetails, unknown>>;
  if (
    typeof raw.businessName !== "string" ||
    typeof raw.name !== "string" ||
    typeof raw.email !== "string"
  ) {
    return { status: "malformed" };
  }
  const businessName = raw.businessName.replace(PASTED, " ").trim();
  const name = raw.name.replace(PASTED, " ").trim();
  for (const value of [businessName, name]) {
    if (CONTROL.test(value) || !value.isWellFormed()) {
      return { status: "malformed" };
    }
  }

  const errors: SignUpErrors = {};
  const business = nameError(businessName, "Enter your business name.");
  if (business) errors.businessName = business;
  const person = nameError(name, "Enter your name.");
  if (person) errors.name = person;
  const address = emailError(raw.email);
  if (address) errors.email = address;
  if (Object.keys(errors).length > 0) return { status: "invalid", errors };

  return {
    status: "ok",
    details: { businessName, name, email: normalizeEmail(raw.email) },
  };
}

/**
 * The whole form: the details, and the Terms box (S102) as `terms`, the version
 * it was ticked for. Every problem is reported at once.
 */
export function checkSignUpForm(input: unknown): SignUpCheck {
  const check = checkSignUp(input);
  if (check.status === "malformed") return check;
  const terms = termsError((input as { terms?: unknown }).terms);
  if (!terms) return check;
  return {
    status: "invalid",
    errors: { ...(check.status === "invalid" ? check.errors : {}), terms },
  };
}
