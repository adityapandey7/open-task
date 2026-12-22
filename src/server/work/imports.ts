// Importing tasks from a spreadsheet, step 1 (E09 S74): the upload is read and
// kept as parsed text. Mapping is S75 and running S76. The actor is checked
// here, not trusted from the caller; no Next.js imports.
import { createHash } from "node:crypto";
import {
  IMPORT_MAX_BYTES,
  IMPORT_PREVIEW_ROWS,
  cleanImportName,
  importError,
  type ImportError,
  type ImportSummary,
} from "../../lib/import-file";
import {
  parseSheetLink,
  sheetError,
  sheetErrorFor,
  sheetExportUrl,
  sheetLabel,
  type SheetError,
} from "../../lib/google-sheets";
import { forWorkspace } from "../data";
import type { SheetFetcher } from "../import/sheet-fetcher";
import { parseImportFile, type ParsedFile } from "../import/parse-file";
import { canOpen } from "../policy/areas";
import type { Db, WorkActor } from "./actor";
import { LIMITED, overUploadLimit } from "./upload-limit";

export interface ImportUpload {
  /** The name the browser gave it. */
  name: string;
  /** The size it said (Content-Length); the bytes read are what count. */
  size: number;
  content: AsyncIterable<Uint8Array>;
}

export type ImportUploadOutcome =
  | { status: "ok"; summary: ImportSummary }
  | { status: "invalid"; error: ImportError }
  | { status: "denied" }
  /** Over the hour's uploads (S108). */
  | typeof LIMITED;

/** Whether this person may import at all (the role; each row is checked by S75 and S76). */
const mayImport = (actor: { role: WorkActor["role"] }) =>
  canOpen(actor.role, "import");

export type ImportGate =
  | { status: "ok" }
  /** The people to ask, by name (null if none is active). */
  | { status: "denied"; admin: string | null; manager: string | null };

/** Null for a client user, who has no such page. */
export async function getImportGate(
  actor: WorkActor,
  db?: Db,
): Promise<ImportGate | null> {
  if (actor.role === "CLIENT") return null;
  if (mayImport(actor)) return { status: "ok" };
  const people = (await forWorkspace(actor, db).members.people()).filter(
    (person) => person.deactivatedAt === null,
  );
  const first = (role: "ADMIN" | "MANAGER") => {
    const person = people.find((candidate) => candidate.role === role);
    return person ? person.name?.trim() || person.email : null;
  };
  return { status: "denied", admin: first("ADMIN"), manager: first("MANAGER") };
}

/**
 * Reads the stream, but never past the limit: the first byte over it is
 * enough to refuse. Null when it was over.
 */
async function readLimited(
  content: AsyncIterable<Uint8Array>,
): Promise<{ bytes: Buffer } | { over: number }> {
  const parts: Buffer[] = [];
  let total = 0;
  for await (const chunk of content) {
    total += chunk.byteLength;
    if (total > IMPORT_MAX_BYTES) return { over: total };
    parts.push(Buffer.from(chunk));
  }
  return { bytes: Buffer.concat(parts, total) };
}

/**
 * Reads, checks and keeps an uploaded file. Nothing is stored unless the file
 * is a good CSV or .xlsx within the limits; a repeat of an earlier file is
 * kept too and only reported.
 */
export async function uploadImportFile(
  actor: WorkActor,
  upload: ImportUpload,
  db?: Db,
): Promise<ImportUploadOutcome> {
  if (!mayImport(actor)) return { status: "denied" };
  const name = cleanImportName(upload.name);
  const shown = name ?? "This file";
  const invalid = (error: ImportError): ImportUploadOutcome => ({
    status: "invalid",
    error,
  });
  const declared =
    Number.isSafeInteger(upload.size) && upload.size >= 0 ? upload.size : 0;
  if (declared > IMPORT_MAX_BYTES) {
    return invalid(importError("too-large", shown, { size: declared }));
  }
  if (await overUploadLimit(actor, forWorkspace(actor, db))) return LIMITED;
  const read = await readLimited(upload.content);
  if ("over" in read) {
    return invalid(
      importError("too-large", shown, { size: Math.max(declared, read.over) }),
    );
  }
  if (name === null) return invalid(importError("unreadable", shown));

  const parsed = await parseImportFile(name, read.bytes);
  if (!parsed.ok) return invalid(parsed.error);
  return {
    status: "ok",
    summary: await keepParsedImport(actor, name, read.bytes, parsed, db),
  };
}

export type SheetOutcome =
  | { status: "ok"; summary: ImportSummary }
  | { status: "invalid"; error: SheetError }
  | { status: "denied" }
  /** Over the hour's uploads (S108). */
  | typeof LIMITED;

/**
 * Reads one Google Sheet from its link (S77): the role is checked first, the
 * link is validated, the fetch address is built here from the sheet id (and
 * tab number) alone, and what comes back goes through the same reading, limits
 * and storing as an uploaded CSV. Nothing is stored unless it all passes.
 * `fetcher` is the adapter; tests pass a fake.
 */
export async function importGoogleSheet(
  actor: WorkActor,
  link: unknown,
  fetcher: SheetFetcher,
  db?: Db,
): Promise<SheetOutcome> {
  if (!mayImport(actor)) return { status: "denied" };
  const invalid = (error: SheetError): SheetOutcome => ({ status: "invalid", error });
  const parsedLink = parseSheetLink(link);
  if (!parsedLink.ok) return invalid(sheetError(parsedLink.problem));
  if (await overUploadLimit(actor, forWorkspace(actor, db))) return LIMITED;
  const { id, gid } = parsedLink;
  const fetched = await fetcher.fetchCsv(sheetExportUrl(id, gid));
  switch (fetched.status) {
    case "not-shared":
      return invalid(sheetError("private"));
    case "not-found":
      return invalid(sheetError("not-found"));
    case "too-large":
      return invalid(sheetError("too-large", { size: fetched.size }));
    case "timeout":
      return invalid(sheetError("timeout"));
    case "unavailable":
      return invalid(sheetError("unavailable"));
    case "not-csv":
      return invalid(sheetError("unreadable"));
    case "ok":
      break;
  }
  // The fetcher is trusted to cap the size, and is not relied on for it.
  if (fetched.bytes.length > IMPORT_MAX_BYTES) {
    return invalid(sheetError("too-large", { size: fetched.bytes.length }));
  }
  // A sign-in page sent as if it were the data.
  if (/^\s*<(!doctype\s+html|html)\b/i.test(fetched.bytes.subarray(0, 512).toString("utf8"))) {
    return invalid(sheetError("private"));
  }
  const label = sheetLabel(id);
  const parsed = await parseImportFile(`${label}.csv`, fetched.bytes);
  if (!parsed.ok) {
    const { code, size, rows, columns } = parsed.error;
    return invalid(sheetErrorFor(code, { size, rows, columns }));
  }
  return {
    status: "ok",
    summary: await keepParsedImport(actor, label, fetched.bytes, parsed, db),
  };
}

/**
 * Keeps a file that was read and passed every check (the batch and its rows,
 * in one transaction), and tells what the page shows. The upload and S77's
 * Google Sheet both end here, so that they are the same from then on.
 */
async function keepParsedImport(
  actor: WorkActor,
  name: string,
  bytes: Buffer,
  parsed: Extract<ParsedFile, { ok: true }>,
  db?: Db,
): Promise<ImportSummary> {
  const sha = createHash("sha256").update(bytes).digest("hex");
  const data = forWorkspace(actor, db);
  const repeats = await data.imports.repeatsOf(sha);
  const { table } = parsed;
  const batchId = await data.transaction((tx) =>
    tx.imports.createBatch(
      {
        createdById: actor.membershipId,
        fileName: name,
        fileSha256: sha,
        fileSize: bytes.length,
        fileKind: parsed.kind,
        sheetName: parsed.sheet?.name ?? null,
        headers: table.headers,
        rowCount: table.rows.length,
        columnCount: table.columnCount,
      },
      table.rows,
    ),
  );
  return {
    batchId,
    fileName: name,
    fileKind: parsed.kind,
    fileSize: bytes.length,
    rowCount: table.rows.length,
    columnCount: table.columnCount,
    headers: table.headers,
    preview: table.rows.slice(0, IMPORT_PREVIEW_ROWS),
    detail: parsed.detail,
    sheet: parsed.sheet,
    repeat:
      repeats.times > 0 && repeats.lastAt
        ? { times: repeats.times, lastAt: repeats.lastAt.toISOString() }
        : null,
  };
}
