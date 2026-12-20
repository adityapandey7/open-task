// Google Sheets links for the import (E09 S77). Pure: no I/O, so that the page
// and the server share the rules and the wording.
//
// The pasted text is only ever read, never fetched: what is checked here is the
// sheet id (and the tab number), and the address that is fetched is built from
// those two by `sheetExportUrl`. Only one host is ever involved, with no port,
// no user information and no path from the person.
import {
  IMPORT_MAX_BYTES,
  IMPORT_MAX_COLUMNS,
  IMPORT_MAX_ROWS,
  fileSize,
  type ImportErrorCode,
} from "./import-file";

export const SHEETS_HOST = "docs.google.com";
export const SHEETS_PREFIX = "https://docs.google.com/spreadsheets/";
/** The longest link read at all; a real link is a few hundred characters. */
export const SHEET_LINK_MAX = 2_000;
/** Real ids are 44 characters; the bounds only keep out the absurd. */
const ID = /^[A-Za-z0-9_-]{20,100}$/;
const GID = /^\d{1,15}$/;

export type LinkProblem =
  | "empty-input"
  | "not-a-link"
  | "not-sheets"
  | "is-doc"
  | "bad-gid";

export type ParsedSheetLink =
  | { ok: true; id: string; gid: string | null }
  | { ok: false; problem: LinkProblem };

const refuse = (problem: LinkProblem): ParsedSheetLink => ({ ok: false, problem });

/** Other Google products' paths, to say what the link is. */
const DOC_PATHS = /^\/(document|presentation|forms|drawings)\//;

/**
 * Whether the text is a link to one Google Sheet, and which. Strict: https, the
 * host exactly `docs.google.com` (no look-alike, no trailing dot, no IP), no
 * user information, no port, and a path of the `/spreadsheets/d/<id>` kind.
 */
export function parseSheetLink(input: unknown): ParsedSheetLink {
  if (typeof input !== "string") return refuse("empty-input");
  const text = input.trim();
  if (text === "") return refuse("empty-input");
  if (text.length > SHEET_LINK_MAX || /[\u0000-\u001f\u007f\s]/.test(text)) {
    return refuse("not-a-link");
  }
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return refuse("not-a-link");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return refuse("not-a-link");
  }
  // The written authority, before the parser tidies it (":443" would vanish).
  const authority = (text.split("://", 2)[1] ?? "").split(/[/?#\\]/, 1)[0];
  if (
    url.protocol !== "https:" ||
    url.hostname !== SHEETS_HOST ||
    url.username !== "" ||
    url.password !== "" ||
    url.port !== "" ||
    authority.includes("@") ||
    authority.includes(":")
  ) {
    return refuse("not-sheets");
  }
  if (DOC_PATHS.test(url.pathname)) return refuse("is-doc");
  const path = url.pathname.match(
    /^\/spreadsheets\/(?:u\/\d{1,2}\/)?d\/([^/]+)(?:\/(?:edit|view|htmlview|copy|preview|export)?)?$/,
  );
  if (!path || !ID.test(path[1])) return refuse("not-sheets");
  const fragment = new URLSearchParams(url.hash.replace(/^#/, ""));
  const given = url.searchParams.get("gid") ?? fragment.get("gid");
  if (given !== null && !GID.test(given)) return refuse("bad-gid");
  return { ok: true, id: path[1], gid: given };
}

/** The one address that is fetched, built here from validated parts only. */
export function sheetExportUrl(id: string, gid: string | null): string {
  if (!ID.test(id) || (gid !== null && !GID.test(gid))) {
    throw new Error("The sheet id or tab number is not valid.");
  }
  return `${SHEETS_PREFIX}d/${id}/export?format=csv${gid === null ? "" : `&gid=${gid}`}`;
}

/** The name the import keeps for a sheet: never a file name from the person. */
export const sheetLabel = (id: string) => `Google Sheet ${id}`;

export type SheetErrorCode =
  | LinkProblem
  | "private"
  | "not-found"
  | "too-large"
  | "too-many-rows"
  | "too-many-columns"
  | "no-rows"
  | "empty"
  | "unreadable"
  | "timeout"
  | "unavailable";

/** A refusal as the page shows it. `field` ones sit under the input. */
export interface SheetError {
  code: SheetErrorCode;
  title: string;
  text: string;
  field: boolean;
}

const count = new Intl.NumberFormat("en-US");

export function sheetError(
  code: SheetErrorCode,
  facts: { size?: number; rows?: number; columns?: number } = {},
): SheetError {
  const alert = (title: string, text: string): SheetError => ({
    code,
    title,
    text,
    field: false,
  });
  const field = (text: string): SheetError => ({ code, title: text, text, field: true });
  switch (code) {
    case "empty-input":
      return field("Paste the link of a Google Sheet.");
    case "not-a-link":
      return field(
        `This is not a web link. Paste the full link, which starts with ${SHEETS_PREFIX}`,
      );
    case "not-sheets":
      return field(
        `Only Google Sheets links are supported. The link must start with ${SHEETS_PREFIX}.`,
      );
    case "is-doc":
      return field(
        "This is a Google Doc, not a Google Sheet. Open the sheet and copy its link.",
      );
    case "bad-gid":
      return field(
        "The tab number in this link is not valid. Open the sheet and copy its link again.",
      );
    case "private":
      return alert(
        "This sheet is not shared.",
        'We could not read it because it is private. Set sharing to "Anyone with the link" (Viewer), then try again.',
      );
    case "not-found":
      return alert(
        "We could not find that sheet.",
        "Check the link, or open the sheet and copy its link again.",
      );
    case "too-large":
      return alert(
        "This sheet is too large.",
        `Its data is ${fileSize(facts.size ?? 0)}. The limit is ${fileSize(IMPORT_MAX_BYTES)}. Remove columns you do not need, or split the sheet into smaller tabs or sheets.`,
      );
    case "too-many-rows":
      return alert(
        "This sheet is too large.",
        `The sheet has ${count.format(facts.rows ?? 0)} rows. You can import up to ${count.format(IMPORT_MAX_ROWS)} rows at a time. Split the sheet into smaller tabs or sheets.`,
      );
    case "too-many-columns":
      return alert(
        "This sheet has too many columns.",
        `The sheet has ${count.format(facts.columns ?? 0)} columns. The limit is ${IMPORT_MAX_COLUMNS}. Remove the columns you do not need and try again.`,
      );
    case "no-rows":
      return alert(
        "This sheet has no tasks in it.",
        "The sheet has a header row but no data rows.",
      );
    case "empty":
      return alert(
        "This sheet is empty.",
        "There is nothing in it. Add a header row and at least one row of data, then try again.",
      );
    case "unreadable":
      return alert(
        "We could not read this sheet.",
        "Google did not send a table we can read. Open the sheet, check that the tab has data, and try again.",
      );
    case "timeout":
      return alert(
        "We could not reach Google Sheets.",
        "The sheet did not respond in time. Nothing was imported. Wait a moment and try again.",
      );
    case "unavailable":
      return alert(
        "We could not reach Google Sheets.",
        "Google could not give us the sheet just now. Nothing was imported. Wait a moment and try again.",
      );
  }
}

/** A refusal of the shared table check, as a sheet's wording. */
export function sheetErrorFor(
  code: ImportErrorCode,
  facts: { size?: number; rows?: number; columns?: number } = {},
): SheetError {
  switch (code) {
    case "too-large":
      return sheetError("too-large", facts);
    case "too-many-rows":
      return sheetError("too-many-rows", facts);
    case "too-many-columns":
      return sheetError("too-many-columns", facts);
    case "no-rows":
      return sheetError("no-rows");
    case "empty":
      return sheetError("empty");
    default:
      return sheetError("unreadable");
  }
}
