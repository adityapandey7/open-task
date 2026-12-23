// How often an email may be asked for (E01 S101), and who is asking. Pure.
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

export interface Limit {
  max: number;
  windowMs: number;
}

export const LIMITS = {
  /**
   * Per address. The window is the 15 minutes a link works for, and a new link
   * does not stop an older one, so whoever is over the limit still has working
   * links in their inbox: the page's "a link is on its way" stays fair.
   */
  signInAddress: { max: 5, windowMs: 15 * MINUTE },
  signUpAddress: { max: 5, windowMs: 15 * MINUTE },
  /** Per network address, sign-in and sign-up together. An office shares one. */
  network: { max: 60, windowMs: 15 * MINUTE },
  /** All sign-ups: the only email anyone can have sent to an address we do not know. */
  signUpTotal: { max: 300, windowMs: HOUR },
  /** Invitations: per address from every workspace together, and per workspace. */
  inviteAddress: { max: 10, windowMs: HOUR },
  inviteWorkspace: { max: 100, windowMs: HOUR },
  /** Links to a new address of an account (E11 S142): per person, and per address. */
  emailChangePerson: { max: 5, windowMs: HOUR },
  emailChangeAddress: { max: 5, windowMs: HOUR },
} as const satisfies Record<string, Limit>;

export type LimitName = keyof typeof LIMITS;

/**
 * The caller's network address, or null when it cannot be trusted. Anyone can
 * send an X-Forwarded-For header; only the entries added by our own proxies, at
 * its right-hand end, are true. `hops` is how many proxies there are (TRUSTED_PROXY_HOPS).
 * An IPv6 caller usually holds a whole /64, so that is what is counted.
 */
export function callerNetwork(
  forwardedFor: string | null,
  hops: string | undefined,
): string | null {
  const count = Number(hops);
  if (!hops || !Number.isInteger(count) || count < 1) return null;
  const entry = (forwardedFor ?? "").split(",").at(-count)?.trim().toLowerCase();
  if (!entry) return null;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(entry);
  if (mapped) return mapped[1];
  if (/^\d+\.\d+\.\d+\.\d+$/.test(entry)) return entry;
  if (!/^[0-9a-f:]+$/.test(entry) || !entry.includes(":")) return null;
  const [head, tail] = entry.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const groups =
    tail === undefined
      ? left
      : [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right];
  return `${groups.slice(0, 4).map((group) => group.replace(/^0+(?=.)/, "")).join(":")}::/64`;
}
