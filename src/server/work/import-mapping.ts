// Importing tasks, step 2 (E09 S75): the columns of an uploaded file are matched
// to task fields, and every row is checked on the server against the real
// clients, people and statuses of the workspace. Nothing here creates a task
// (S76 does, with the same `checkImportRow`). Every function checks the actor
// itself; no Next.js imports.
import { IMPORT_MAX_ROWS } from "../../lib/import-file";
import {
  IMPORT_FIELDS,
  IMPORT_PAGE_SIZE,
  checkMappingInput,
  decodeFixes,
  encodeFix,
  mappingProblems,
  mappingUsable,
  suggestMapping,
  type DateOrder,
  type Fix,
  type ImportField,
  type ImportMapping,
  type MappingProblems,
  type Suggestion,
} from "../../lib/import-mapping";
import {
  checkImportRow,
  commonestFlag,
  firstAmbiguousDate,
  matchesFilter,
  ROW_FILTERS,
  summarise,
  unknownGroups,
  type ImportLookups,
  type PreviewSummary,
  type RowCheck,
  type RowFilter,
  type UnknownGroup,
} from "../../lib/import-validate";
import { forWorkspace, type ImportBatchRecord, type ScopedData } from "../data";
import { canOpen } from "../policy/areas";
import { scopeFor } from "../policy/permissions";
import type { Db, WorkActor } from "./actor";
import { workspaceStatuses, defaultStatus } from "./statuses";
import { mayEverOwn } from "./tasks";

const mayImport = (actor: { role: WorkActor["role"] }) =>
  canOpen(actor.role, "import");

/** Everything a row is checked against, as this actor may use it. */
export async function importLookups(
  actor: WorkActor,
  data: Pick<ScopedData, "clients" | "projects" | "members" | "statuses">,
): Promise<ImportLookups> {
  const limited = scopeFor(actor.role, "import.manage") !== "all";
  const [clients, projects, people, statuses] = await Promise.all([
    data.clients.list(),
    data.projects.list(),
    data.members.people(),
    workspaceStatuses(data),
  ]);
  const assigned = (managers: { membershipId: string }[]) =>
    !limited || managers.some((m) => m.membershipId === actor.membershipId);
  const owners = people.filter(mayEverOwn);
  const self = people.find((p) => p.id === actor.membershipId);
  return {
    clients: clients.map((c) => ({ id: c.id, name: c.name, assigned: assigned(c.managers) })),
    projects: projects.map((p) => ({ id: p.id, name: p.name, clientId: p.client.id })),
    people: owners.map((p) => ({
      id: p.id,
      name: p.name?.trim() || p.email,
      email: p.email,
      clientIds:
        p.role === "MANAGER"
          ? clients.filter((c) => c.managers.some((m) => m.membershipId === p.id)).map((c) => c.id)
          : null,
    })),
    statuses: statuses.map((s) => ({ id: s.id, name: s.name })),
    defaultStatusId: defaultStatus(statuses).id,
    importer: { id: actor.membershipId, name: self?.name?.trim() || self?.email || "You" },
    limited,
  };
}

export interface BatchView {
  id: string;
  fileName: string;
  fileKind: "CSV" | "XLSX";
  rowCount: number;
  columnCount: number;
  headers: string[];
  /** The first filled cell of each column, as an example. */
  examples: string[];
}

export interface PreviewRow {
  rowNumber: number;
  state: RowCheck["state"];
  shown: RowCheck["shown"];
  problems: { field: ImportField; level: "flag" | "warn"; text: string }[];
}

export interface Preview {
  summary: PreviewSummary;
  filter: RowFilter;
  page: number;
  pages: number;
  /** The columns the table has, in order. */
  columns: ImportField[];
  rows: PreviewRow[];
  /** Over every flagged row, whatever the filter. */
  groups: UnknownGroup[];
  /** The first date written two ways, and the date fields that hold one. */
  ambiguous: { example: string; fields: ImportField[] } | null;
  /** When nothing can be imported: the commonest reason. */
  commonest: { code: string; text: string } | null;
}

export interface MappingScreen {
  batch: BatchView;
  suggestions: Suggestion[];
  mapping: ImportMapping;
  dateOrder: DateOrder | null;
  fixes: Fix[];
  /** The mapping was saved before (the batch is MAPPED). */
  saved: boolean;
  /** For "Use instead": what the person may point a value at. */
  options: {
    clients: { id: string; name: string }[];
    people: { id: string; name: string }[];
    statuses: { id: string; name: string }[];
  };
  /** A Manager: the clients they may import for. */
  limitedTo: string[] | null;
  preview: Preview | null;
}

export type MappingRead =
  | { status: "denied" }
  /** No such batch in this workspace (or an id that is not one). */
  | { status: "not-found" }
  /** Already run: it cannot be mapped again. */
  | { status: "stale"; fileName: string; batchStatus: "RUNNING" | "DONE" }
  | { status: "ok"; screen: MappingScreen };

export type PreviewRead =
  | Exclude<MappingRead, { status: "ok" }>
  | { status: "invalid" }
  /** The mapping cannot be previewed (no Title, or a field twice). */
  | { status: "ok"; preview: Preview | null; problems: MappingProblems };

export type SaveOutcome =
  | { status: "denied" }
  | { status: "not-found" }
  | { status: "stale" }
  | { status: "invalid"; reason: "malformed" | "title" | "duplicate" | "none-ready" }
  | { status: "ok"; summary: PreviewSummary };

type Found =
  | { status: "denied" | "not-found" }
  | { status: "stale"; fileName: string; batchStatus: "RUNNING" | "DONE" }
  | { status: "ok"; batch: ImportBatchRecord };

async function findBatch(actor: WorkActor, id: unknown, db?: Db): Promise<Found> {
  if (!mayImport(actor)) return { status: "denied" };
  if (typeof id !== "string") return { status: "not-found" };
  const batch = await forWorkspace(actor, db).imports.batch(id);
  if (!batch) return { status: "not-found" };
  // A file is its uploader's: another person with import rights (a Manager) must
  // not read its rows, whichever clients they name. An Admin may take any over.
  if (batch.createdById !== actor.membershipId && actor.role !== "ADMIN") {
    return { status: "not-found" };
  }
  if (batch.status === "RUNNING" || batch.status === "DONE") {
    return { status: "stale", fileName: batch.fileName, batchStatus: batch.status };
  }
  return { status: "ok", batch };
}

const DATE_FIELDS = ["startDate", "dueDate"] as const;

const columnsOf = (mapping: ImportMapping): ImportField[] =>
  IMPORT_FIELDS.filter((field) => mapping.includes(field));

/** Rows as stored, checked in order. */
async function checkAll(
  actor: WorkActor,
  batch: ImportBatchRecord,
  input: { mapping: ImportMapping; dateOrder: DateOrder; fixes: readonly Fix[] },
  db?: Db,
) {
  const data = forWorkspace(actor, db);
  const [lookups, rows] = await Promise.all([
    importLookups(actor, data),
    data.imports.rows(batch.id, 0, IMPORT_MAX_ROWS),
  ]);
  return {
    rows,
    checks: rows.map((row) => checkImportRow(row, input, lookups)),
  };
}

function buildPreview(
  rows: { rowNumber: number; cells: string[] }[],
  checks: RowCheck[],
  mapping: ImportMapping,
  query: { filter: RowFilter; page: number },
): Preview {
  const summary = summarise(checks);
  const shown = checks.filter((check) => matchesFilter(check, query.filter));
  const pages = Math.max(1, Math.ceil(shown.length / IMPORT_PAGE_SIZE));
  const page = Math.min(Math.max(1, query.page), pages);
  const fields = DATE_FIELDS.filter((field) => mapping.includes(field));
  let ambiguous: Preview["ambiguous"] = null;
  const holding: ImportField[] = [];
  let example: string | null = null;
  for (const field of fields) {
    const column = mapping.indexOf(field);
    const found = firstAmbiguousDate(rows.map((row) => row.cells[column] ?? ""));
    if (found) {
      holding.push(field);
      example ??= found;
    }
  }
  if (example) ambiguous = { example, fields: holding };
  return {
    summary,
    filter: query.filter,
    page,
    pages,
    columns: columnsOf(mapping),
    rows: shown.slice((page - 1) * IMPORT_PAGE_SIZE, page * IMPORT_PAGE_SIZE).map((check) => ({
      rowNumber: check.rowNumber,
      state: check.state,
      shown: check.shown,
      problems: check.problems.map(({ field, level, text }) => ({ field, level, text })),
    })),
    groups: unknownGroups(checks.filter((check) => check.state === "flagged")),
    ambiguous,
    commonest: summary.ready === 0 ? commonestFlag(checks) : null,
  };
}

const cleanQuery = (query: unknown) => {
  const { filter, page } = (query ?? {}) as { filter?: unknown; page?: unknown };
  return {
    filter: ROW_FILTERS.find((f) => f === filter) ?? "all",
    page: typeof page === "number" && Number.isInteger(page) && page > 0 ? page : 1,
  };
};

/**
 * Step 2 as it opens: the file's columns, the mapping (saved, else suggested
 * from the headers) and the preview it gives.
 */
export async function openImportMapping(
  actor: WorkActor,
  batchId: unknown,
  db?: Db,
): Promise<MappingRead> {
  const found = await findBatch(actor, batchId, db);
  if (found.status !== "ok") return found;
  const { batch } = found;
  const data = forWorkspace(actor, db);
  const suggestions = suggestMapping(batch.headers);
  const saved = batch.status === "MAPPED" && batch.mapping.length === batch.headers.length;
  const mapping: ImportMapping = saved
    ? (batch.mapping as ImportMapping)
    : suggestions.map((s) => s.field);
  const fixes = saved ? decodeFixes(batch.fixes) : [];
  const dateOrder = saved ? batch.dateOrder : null;
  const [lookups, rows] = await Promise.all([
    importLookups(actor, data),
    data.imports.rows(batch.id, 0, IMPORT_MAX_ROWS),
  ]);
  const examples = batch.headers.map(
    (_, column) => rows.find((row) => (row.cells[column] ?? "") !== "")?.cells[column] ?? "",
  );
  let preview: Preview | null = null;
  if (mappingUsable(mappingProblems(mapping))) {
    const checks = rows.map((row) =>
      checkImportRow(row, { mapping, dateOrder: dateOrder ?? "dmy", fixes }, lookups),
    );
    preview = buildPreview(rows, checks, mapping, { filter: "all", page: 1 });
  }
  return {
    status: "ok",
    screen: {
      batch: {
        id: batch.id,
        fileName: batch.fileName,
        fileKind: batch.fileKind,
        rowCount: batch.rowCount,
        columnCount: batch.columnCount,
        headers: batch.headers,
        examples,
      },
      suggestions,
      mapping,
      dateOrder,
      fixes,
      saved,
      options: {
        clients: lookups.clients.filter((c) => c.assigned).map(({ id, name }) => ({ id, name })),
        people: lookups.people.map(({ id, name }) => ({ id, name })),
        statuses: lookups.statuses,
      },
      limitedTo: lookups.limited
        ? lookups.clients.filter((c) => c.assigned).map((c) => c.name)
        : null,
      preview,
    },
  };
}

/** The preview for a mapping that is not saved (every change of the page asks). */
export async function previewImport(
  actor: WorkActor,
  batchId: unknown,
  input: unknown,
  query: unknown,
  db?: Db,
): Promise<PreviewRead> {
  const found = await findBatch(actor, batchId, db);
  if (found.status !== "ok") return found;
  const { batch } = found;
  const checked = checkMappingInput(input, batch.headers.length);
  if (!checked) return { status: "invalid" };
  const problems = mappingProblems(checked.mapping);
  if (!mappingUsable(problems)) return { status: "ok", preview: null, problems };
  const { rows, checks } = await checkAll(
    actor,
    batch,
    { ...checked, dateOrder: checked.dateOrder ?? "dmy" },
    db,
  );
  return {
    status: "ok",
    preview: buildPreview(rows, checks, checked.mapping, cleanQuery(query)),
    problems,
  };
}

/**
 * Keeps the mapping and the checked rows (flagged rows SKIPPED with their
 * reason, the rest PENDING), and marks the batch MAPPED. No task is created.
 */
export async function saveImportMapping(
  actor: WorkActor,
  batchId: unknown,
  input: unknown,
  db?: Db,
  now: Date = new Date(),
): Promise<SaveOutcome> {
  const found = await findBatch(actor, batchId, db);
  if (found.status === "stale") return { status: "stale" };
  if (found.status !== "ok") return found;
  const { batch } = found;
  const checked = checkMappingInput(input, batch.headers.length);
  if (!checked) return { status: "invalid", reason: "malformed" };
  const problems = mappingProblems(checked.mapping);
  if (problems.titleMissing) return { status: "invalid", reason: "title" };
  if (problems.duplicates.length > 0) return { status: "invalid", reason: "duplicate" };
  const dateOrder = checked.dateOrder ?? "dmy";
  const { checks } = await checkAll(actor, batch, { ...checked, dateOrder }, db);
  const summary = summarise(checks);
  if (summary.ready === 0) return { status: "invalid", reason: "none-ready" };

  return forWorkspace(actor, db).transaction(async (tx): Promise<SaveOutcome> => {
    // The role and the membership as they are now, not as the page saw them.
    const asking = await tx.members.hold(actor.membershipId);
    if (!asking || asking.deactivatedAt !== null || asking.role !== actor.role) {
      return { status: "denied" };
    }
    const saved = await tx.imports.saveMapping(batch.id, {
      mapping: checked.mapping,
      dateOrder,
      fixes: checked.fixes.map(encodeFix),
      mappedAt: now,
      mappedById: actor.membershipId,
      rows: checks.map((check) => ({
        rowNumber: check.rowNumber,
        skipped: check.state === "flagged",
        reason: check.reason,
      })),
    });
    return saved ? { status: "ok", summary } : { status: "stale" };
  });
}
