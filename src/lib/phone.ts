// Phone numbers (S40), shared by the profile form and the server so both agree
// on what a number is. India first: ten digits are read as +91. Anything else
// must start with "+" and the country code (E.164, up to 15 digits).

export const PHONE_ERROR =
  "Enter a valid phone number. For India use 10 digits, like 98765 43210. For other countries start with + and the country code, like +44 20 7946 0958.";

/** A saved number is exactly this: "+", a country code not starting with 0, 8 to 15 digits. */
export const E164 = /^\+[1-9][0-9]{7,14}$/;

export type ParsedPhone =
  | { status: "empty" }
  | { status: "ok"; phone: string }
  | { status: "invalid" };

// What people type between digit groups.
const SEPARATORS = /[\s\-.()]/g;

/** Reads what was typed. An empty box is not invalid: it removes the number. */
export function parsePhone(value: unknown): ParsedPhone {
  if (typeof value !== "string") return { status: "invalid" };
  const typed = value.normalize("NFKC").trim();
  if (typed === "") return { status: "empty" };
  const compact = typed.replace(SEPARATORS, "");
  if (compact.startsWith("+")) {
    return E164.test(compact) ? { status: "ok", phone: compact } : { status: "invalid" };
  }
  if (/^[0-9]{10}$/.test(compact)) return { status: "ok", phone: `+91${compact}` };
  return { status: "invalid" };
}

/** The message to show for a number that cannot be used, or null when it can (or is empty). */
export function phoneError(value: unknown): string | null {
  return parsePhone(value).status === "invalid" ? PHONE_ERROR : null;
}

// Country codes of two digits that are in use; one digit is 1 and 7, the rest have three.
const TWO_DIGIT = new Set(
  "20 27 30 31 32 33 34 36 39 40 41 43 44 45 46 47 48 49 51 52 53 54 55 56 57 58 60 61 62 63 64 65 66 81 82 84 86 90 91 92 93 94 95 98".split(
    " ",
  ),
);

function countryCodeLength(digits: string): number {
  if (digits[0] === "1" || digits[0] === "7") return 1;
  return TWO_DIGIT.has(digits.slice(0, 2)) ? 2 : 3;
}

/** "+91 98765 43210" for India, "+971 501 234 567" and so on elsewhere. */
export function formatPhone(phone: string): string {
  if (!E164.test(phone)) return phone;
  const digits = phone.slice(1);
  if (digits.startsWith("91") && digits.length === 12) {
    return `+91 ${digits.slice(2, 7)} ${digits.slice(7)}`;
  }
  const length = countryCodeLength(digits);
  const groups = digits.slice(length).match(/.{1,3}/g) ?? [];
  // A last group of one or two digits joins the one before it.
  if (groups.length > 1 && groups[groups.length - 1].length < 3) {
    groups.splice(-2, 2, groups.slice(-2).join(""));
  }
  return `+${digits.slice(0, length)} ${groups.join(" ")}`;
}
