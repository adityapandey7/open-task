// How the portal's approvals inbox shows a deliverable (S36). Pure: shared by
// the server (which decides what may be shown inline) and the pages.
import { extensionOf } from "./deliverable";

/** What the inbox draws for a deliverable. */
export type PreviewKind = "image" | "pdf" | "download" | "link";

/**
 * Types a browser shows safely on its own: images and PDF. Everything else is
 * offered as a download, a link is never fetched by the portal.
 */
const IMAGES = new Set(["png", "jpg", "jpeg", "gif", "webp"]);

export function previewKind(
  source: { kind: "link" } | { kind: "file"; name: string },
): PreviewKind {
  if (source.kind === "link") return "link";
  const extension = extensionOf(source.name);
  if (extension === "pdf") return "pdf";
  if (extension && IMAGES.has(extension)) return "image";
  return "download";
}

/** Whether a file may be sent for display in the page rather than saved. */
export const isInline = (name: string): boolean =>
  previewKind({ kind: "file", name }) !== "download";

/** The two views of the inbox. */
export type InboxTab = "waiting" | "decided";

/** The tab a query parameter names; anything else is the first. */
export const parseTab = (value: unknown): InboxTab =>
  value === "decided" ? "decided" : "waiting";

/** The nav badge: what is waiting, and "99+" beyond. */
export const countLabel = (count: number): string =>
  count > 99 ? "99+" : String(count);

/** How many decided requests the inbox lists. */
export const DECIDED_SHOWN = 50;
