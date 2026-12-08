// Shared by the sign-in form and the server, so both agree on what an address is.

/** Matches how addresses are stored: NFKC, trimmed, lowercase. */
export function normalizeEmail(value: string): string {
  return value.normalize("NFKC").trim().toLowerCase();
}

// One "@", a dot in the domain, and nothing an address parser could split on.
const FULL_ADDRESS = /^[^\s@",;<>\0]+@[^\s@",;<>\0]+\.[^\s@",;<>\0.]+$/;

/** The message to show for an unusable address, or null when it is usable. */
export function emailError(value: string): string | null {
  const email = normalizeEmail(value);
  if (email === "") return "Enter your email address.";
  if (email.length > 254 || !FULL_ADDRESS.test(email)) {
    return "Enter a full email address, like you@company.com.";
  }
  return null;
}
