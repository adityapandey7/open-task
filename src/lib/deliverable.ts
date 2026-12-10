// A task's deliverable: what may be attached. Shared by the task page and the
// server; the server's answer is the one that counts.
import { CONTROL } from "./sign-up";

export const MAX_FILE_BYTES = 25 * 1024 * 1024;
export const FILE_NAME_MAX = 200;
export const LINK_MAX_LENGTH = 2_000;

/** By extension. The content type served is this one, never the uploader's. */
export const FILE_TYPES = {
  pdf: { label: "PDF", mime: "application/pdf" },
  png: { label: "PNG", mime: "image/png" },
  jpg: { label: "JPG", mime: "image/jpeg" },
  jpeg: { label: "JPG", mime: "image/jpeg" },
  gif: { label: "GIF", mime: "image/gif" },
  webp: { label: "WebP", mime: "image/webp" },
  doc: { label: "Word", mime: "application/msword" },
  docx: {
    label: "Word",
    mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  },
  xls: { label: "Excel", mime: "application/vnd.ms-excel" },
  xlsx: {
    label: "Excel",
    mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  },
  ppt: { label: "PowerPoint", mime: "application/vnd.ms-powerpoint" },
  pptx: {
    label: "PowerPoint",
    mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  },
  csv: { label: "CSV", mime: "text/csv" },
  txt: { label: "Text", mime: "text/plain" },
  mp4: { label: "MP4", mime: "video/mp4" },
} as const;
export type FileExtension = keyof typeof FILE_TYPES;

export const FILE_HINT =
  "One file, up to 25 MB. PDF, PNG, JPG, GIF, WebP, Word, Excel, PowerPoint, CSV, text or MP4.";
export const TYPE_NOT_ALLOWED = "That type of file is not allowed.";
export const LINK_INVALID =
  "Enter a full web address that starts with http:// or https://.";

export function extensionOf(name: string): FileExtension | null {
  const dot = name.lastIndexOf(".");
  if (dot < 0) return null;
  const extension = name.slice(dot + 1).toLowerCase();
  return Object.hasOwn(FILE_TYPES, extension)
    ? (extension as FileExtension)
    : null;
}

// Marks that make a name read other than it is, such as a right-to-left
// override that shows "gpj.exe" as "exe.jpg".
const DIRECTION = /\p{Bidi_Control}/gu;
const CONTROLS = /\p{Cc}/gu;

/**
 * The name as it is shown and offered on download. It never decides where the
 * file is kept. Null if nothing usable is left.
 */
export function cleanFileName(input: string): string | null {
  const base = input.split(/[/\\]/).pop() ?? "";
  const clean = base
    .toWellFormed()
    .normalize("NFC")
    .replace(CONTROLS, "")
    .replace(DIRECTION, "")
    .trim()
    // Windows drops trailing dots and spaces, which would change the type.
    .replace(/[. ]+$/, "");
  if (clean === "") return null;
  // Counted in characters, as the database does.
  const characters = [...clean];
  if (characters.length <= FILE_NAME_MAX) return clean;
  const dot = clean.lastIndexOf(".");
  const tail = dot < 0 ? [] : [...clean.slice(dot)].slice(0, 20);
  return [
    ...characters.slice(0, FILE_NAME_MAX - tail.length),
    ...tail,
  ].join("");
}

/** "4.2 MB". Rounded up, so a file over the limit never reads as within it. */
export function sizeLabel(bytes: number): string {
  if (bytes < 1024) return `${bytes} ${bytes === 1 ? "byte" : "bytes"}`;
  const [unit, size] =
    bytes < 1024 * 1024 ? ["KB", 1024] : ["MB", 1024 * 1024];
  return `${Math.ceil((bytes / (size as number)) * 10) / 10} ${unit}`;
}

export const tooLarge = (bytes: number) =>
  `That file is ${sizeLabel(bytes)}. The limit is 25 MB. Add a link instead.`;

/** What can be told from a file's name and size alone; null if acceptable. */
export function fileProblem(name: string, size: number): string | null {
  if (size > MAX_FILE_BYTES) return tooLarge(size);
  const clean = cleanFileName(name);
  return size > 0 && clean && extensionOf(clean) ? null : TYPE_NOT_ALLOWED;
}

export type LinkCheck =
  | { status: "ok"; url: string }
  | { status: "invalid"; error: string };

/**
 * An http or https address with a host and no user name. It is only ever shown
 * and linked to: the server never fetches it. What is kept is the address as
 * the browser would read it, so the destination shown is the real one.
 */
export function checkLink(input: unknown): LinkCheck {
  const invalid = { status: "invalid", error: LINK_INVALID } as const;
  if (typeof input !== "string") return invalid;
  const typed = input.trim();
  if (
    typed.length > LINK_MAX_LENGTH ||
    !/^https?:\/\/[^/\\]/i.test(typed) ||
    /[\s\\]/.test(typed) ||
    CONTROL.test(typed) ||
    !typed.isWellFormed()
  ) {
    return invalid;
  }
  // An "@" before the path is a user name, even an empty one.
  if (typed.split("//")[1].split(/[/?#]/)[0].includes("@")) return invalid;
  let url: URL;
  try {
    url = new URL(typed);
  } catch {
    return invalid;
  }
  if (
    (url.protocol !== "http:" && url.protocol !== "https:") ||
    !url.hostname ||
    url.username ||
    url.password ||
    url.href.length > LINK_MAX_LENGTH
  ) {
    return invalid;
  }
  return { status: "ok", url: url.href };
}
