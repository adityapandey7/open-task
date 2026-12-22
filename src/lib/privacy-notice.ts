// The privacy notice (E11 S92): its version, its text, and the one rule for
// whether someone must accept it. Pure: shared by the server and the pages.
//
// The text is a labelled PLACEHOLDER (plan D8). It is not legal text and must be
// replaced, by the owner and with legal input, before launch; changing the wording
// means raising PRIVACY_NOTICE_VERSION, which asks everyone to accept again.

export const PRIVACY_NOTICE_VERSION = 1;

/** The day this version took effect (a calendar date, not an instant). */
export const PRIVACY_NOTICE_EFFECTIVE = "2026-12-20";

export const PLACEHOLDER_TITLE = "Placeholder text, pending legal review.";
export const PLACEHOLDER_DETAIL =
  "The wording below is not final legal text and must be replaced before launch.";

/** Where the notice can be read without signing in (the emailed approval page links here). */
export const PRIVACY_NOTICE_PATH = "/privacy";
/** Where someone who has not accepted the current version is sent. */
export const PRIVACY_ACCEPT_PATH = "/privacy/accept";

/**
 * Where accepting may go on to besides the person's home: the first page of
 * someone who has just signed up or joined. A fixed list, never an address taken
 * from a request, so the accept page cannot send anyone elsewhere.
 */
export const NOTICE_NEXT_PATHS = [
  "/settings/templates?setup=1",
  "/home?welcome=1",
  "/portal?welcome=1",
] as const;

/** `value` if it is one of NOTICE_NEXT_PATHS, otherwise null. */
export function allowedNext(value: unknown): string | null {
  return typeof value === "string" &&
    (NOTICE_NEXT_PATHS as readonly string[]).includes(value)
    ? value
    : null;
}

/** The accept page, remembering where a new person was headed. */
export function acceptPathThen(next: string): string {
  return `${PRIVACY_ACCEPT_PATH}?next=${encodeURIComponent(next)}`;
}

export type NoticeAudience = "staff" | "client";

export interface NoticeSection {
  heading: string;
  body: string;
}

const STAFF: NoticeSection[] = [
  {
    heading: "What we collect",
    body: "Your name, email address, optional phone number, the tasks and comments you create, and sign-in activity needed to keep your account secure.",
  },
  {
    heading: "Why we use it",
    body: "To run your workspace, send reminders and approval requests, and keep a record of who did what.",
  },
  {
    heading: "Messages",
    body: "WhatsApp reminders are sent only if you turn them on in your profile. You can turn them off at any time.",
  },
  {
    heading: "Your rights",
    body: "You can ask for a copy of your data or ask us to erase it. Contact your workspace Admin.",
  },
];

const CLIENT: NoticeSection[] = [
  {
    heading: "What we collect",
    body: "Your name, email address and the approvals and comments you submit on your projects.",
  },
  {
    heading: "Why we use it",
    body: "To show you the work shared with you and to record your approvals.",
  },
  {
    heading: "Your rights",
    body: "You can ask for a copy of your data or ask us to erase it. Contact the workspace that invited you.",
  },
];

/** What a version of the notice says, for staff or for a portal Client. */
export function noticeSections(audience: NoticeAudience): NoticeSection[] {
  return audience === "client" ? CLIENT : STAFF;
}

/** What changed in a version, for the page that asks people to accept it again. */
export const NOTICE_CHANGES: Record<number, string> = {};
export const DEFAULT_CHANGE =
  "The notice was updated. Read it again before you continue.";

export function changeSummary(version: number): string {
  return NOTICE_CHANGES[version] ?? DEFAULT_CHANGE;
}

const isVersion = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 1;

/**
 * Whether someone must accept the notice: they never have, or the newest version
 * they accepted is older than the one in force. Anything that is not a version
 * number counts as never accepted.
 */
export function needsNotice(
  accepted: number | null | undefined,
  current: number = PRIVACY_NOTICE_VERSION,
): boolean {
  if (!isVersion(accepted)) return true;
  return accepted < current;
}

/** True if `value` is the version in force: acceptance is only ever for that one. */
export function isCurrentVersion(
  value: unknown,
  current: number = PRIVACY_NOTICE_VERSION,
): value is number {
  return isVersion(value) && value === current;
}

const MONTHS = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

/** "20 Dec 2026" from "2026-12-20". */
export function effectiveLabel(date: string = PRIVACY_NOTICE_EFFECTIVE): string {
  const [year, month, day] = date.split("-").map(Number);
  return `${day} ${MONTHS[month - 1]} ${year}`;
}
