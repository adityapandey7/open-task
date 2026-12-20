"use client";

// Import, step 2 (E09 S75): match each column to a task field and see the rows
// as they would become tasks. Every check is the server's (against the real
// clients, people and statuses); this page only asks and shows. Nothing is
// created here: Continue saves the mapping and the checked rows.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  FIELD_LABELS,
  IMPORT_FIELDS,
  IMPORT_PAGE_SIZE,
  joinNames,
  mappingProblems,
  mappingUsable,
  valueKey,
  type DateOrder,
  type Fix,
  type FixField,
  type ImportField,
  type ImportMapping,
} from "@/lib/import-mapping";
import { readDate, showDay, type RowFilter } from "@/lib/import-validate";
import { extensionOf } from "@/lib/import-file";
import type { MappingScreen, Preview } from "@/server/work/import-mapping";
import { Alert, ICON, Icon } from "../import-ui";
import { ImportHeading, ImportSteps } from "../loading-import";
import { previewMapping, saveMapping } from "./actions";

type Gone =
  | { kind: "signed-out" }
  | { kind: "denied" }
  | { kind: "stale" };

type Failure = null | "check" | "save";

const plural = (n: number, one: string, many = `${one}s`) =>
  `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

const FIX_LABEL: Record<FixField, string> = {
  client: "Client",
  person: "Person",
  status: "Status",
};

export function ImportMap({
  screen,
  admin,
  initial,
}: {
  screen: string;
  admin: boolean;
  initial: MappingScreen;
}) {
  const { batch } = initial;
  const router = useRouter();
  const [mapping, setMapping] = useState<ImportMapping>(initial.mapping);
  const [dateOrder, setDateOrder] = useState<DateOrder | null>(initial.dateOrder);
  const [fixes, setFixes] = useState<Fix[]>(initial.fixes);
  const [filter, setFilter] = useState<RowFilter>("all");
  const [page, setPage] = useState(1);
  const [asked, setPreview] = useState<Preview | null>(initial.preview);
  const [asking, setChecking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<Failure>(null);
  const [gone, setGone] = useState<Gone | null>(null);
  const [saved, setSaved] = useState<{ ready: number; flagged: number } | null>(null);
  const sequence = useRef(0);
  const runHref = `/settings/import/run?batch=${encodeURIComponent(batch.id)}`;
  // Step 3's loading screen is ready by the time Continue is pressed.
  useEffect(() => {
    router.prefetch(runHref);
  }, [router, runHref]);

  const problems = mappingProblems(mapping);
  const usable = mappingUsable(problems);
  // Only a mapping that can be previewed has a preview or is being checked.
  const preview = usable ? asked : null;
  const checking = usable && asking;

  /**
   * Asks the server for the preview of what is now chosen. Every change calls
   * it (the preview the server rendered stands for the first); an answer to an
   * older question is dropped.
   */
  function ask(next: {
    mapping: ImportMapping;
    dateOrder: DateOrder | null;
    fixes: Fix[];
    filter: RowFilter;
    page: number;
  }) {
    const mine = ++sequence.current;
    // Nothing to ask for: a request still out is dropped by the sequence.
    if (!mappingUsable(mappingProblems(next.mapping))) return;
    setChecking(true);
    setFailure(null);
    previewMapping(
      screen,
      batch.id,
      { mapping: next.mapping, dateOrder: next.dateOrder, fixes: next.fixes },
      { filter: next.filter, page: next.page },
    )
      .then((answer) => {
        if (mine !== sequence.current) return;
        setChecking(false);
        switch (answer.status) {
          case "ok":
            return setPreview(answer.preview);
          case "denied":
            return setGone({ kind: "denied" });
          case "signed-out":
            return setGone({ kind: "signed-out" });
          case "stale":
          case "not-found":
            return setGone({ kind: "stale" });
          case "stale-screen":
            return window.location.reload();
          default:
            return setFailure("check");
        }
      })
      .catch(() => {
        if (mine !== sequence.current) return;
        setChecking(false);
        setFailure("check");
      });
  }
  const current = { mapping, dateOrder, fixes, filter, page };

  const head = (
    <>
      <p className="imp-crumbs">
        {admin && (
          <>
            <Link href="/settings">Settings</Link> /{" "}
          </>
        )}
        <Link href="/settings/import">Import tasks</Link> / Map columns
      </p>
      <ImportSteps current={2} />
      <ImportHeading
        lead
        title="Map columns and preview"
        text="Match each column of your file to a task field. Step 2 of 3."
      />
    </>
  );

  if (gone) {
    return (
      <div className="imp">
        {head}
        {gone.kind === "signed-out" ? (
          <Alert tone="danger" icon={ICON.lock}>
            <p>
              <strong>Your sign-in expired.</strong>
            </p>
            <p>Sign in again to continue. Your uploaded file is kept, so you can pick up here.</p>
            <Link className="btn btn-primary btn-small" href="/sign-in">
              Sign in
            </Link>
          </Alert>
        ) : gone.kind === "denied" ? (
          <Alert tone="danger" icon={ICON.lock}>
            <p>
              <strong>Your role changed, so this mapping was not saved.</strong>
            </p>
            <p>Only Admins and Managers can import. Ask an Admin to run the import.</p>
            <Link className="btn btn-secondary btn-small" href="/home">
              Back to My Work
            </Link>
          </Alert>
        ) : (
          <Alert tone="danger" icon={ICON.warn}>
            <p>
              <strong>This import is no longer open for mapping.</strong>
            </p>
            <p>It has already been run, or it was removed. Upload the file again to start a new import.</p>
            <Link className="btn btn-primary btn-small" href="/settings/import">
              Upload a file
            </Link>
          </Alert>
        )}
      </div>
    );
  }

  function choose(column: number, field: ImportField | "") {
    const next = mapping.map((now, i) => (i === column ? field : now));
    setMapping(next);
    setSaved(null);
    setPage(1);
    ask({ ...current, mapping: next, page: 1 });
  }

  function setFix(kind: FixField, value: string, id: string) {
    const key = valueKey(value);
    const next = [
      ...fixes.filter((f) => !(f.field === kind && f.value === key)),
      ...(id ? [{ field: kind, value: key, id }] : []),
    ];
    setFixes(next);
    setSaved(null);
    setPage(1);
    ask({ ...current, fixes: next, page: 1 });
  }

  function chooseOrder(order: DateOrder) {
    setDateOrder(order);
    setSaved(null);
    setPage(1);
    ask({ ...current, dateOrder: order, page: 1 });
  }

  function chooseFilter(next: RowFilter) {
    setFilter(next);
    setPage(1);
    ask({ ...current, filter: next, page: 1 });
  }

  function goTo(next: number) {
    setPage(next);
    ask({ ...current, page: next });
  }

  const ready = preview?.summary.ready ?? 0;
  const blocked = !usable || !preview || ready === 0 || checking || saving;

  async function save() {
    if (blocked || saved) return;
    setSaving(true);
    setFailure(null);
    try {
      const answer = await saveMapping(screen, batch.id, { mapping, dateOrder, fixes });
      switch (answer.status) {
        case "ok":
          // Step 3 (S76) shows what will happen and asks to confirm.
          setSaved({ ready: answer.summary.ready, flagged: answer.summary.flagged });
          return router.push(runHref);
        case "denied":
          return setGone({ kind: "denied" });
        case "signed-out":
          return setGone({ kind: "signed-out" });
        case "stale":
        case "not-found":
          return setGone({ kind: "stale" });
        case "stale-screen":
          return window.location.reload();
        default:
          return setFailure("save");
      }
    } catch {
      setFailure("save");
    } finally {
      setSaving(false);
    }
  }

  const label = (field: ImportField) => FIELD_LABELS[field];
  const titleRow = usable || !problems.titleMissing ? -1 : Math.max(0, mapping.indexOf(""));
  const dupOf = (column: number) =>
    problems.duplicates.find((d) => d.columns.includes(column));

  const dateFields = (["startDate", "dueDate"] as const).filter((f) =>
    preview?.ambiguous?.fields.includes(f),
  );

  return (
    <div className="imp">
      {head}
      <div className="imp-file">
        <span className="fi" aria-hidden="true">
          {extensionOf(batch.fileName).slice(0, 3).toUpperCase() || "FILE"}
        </span>
        <div className="meta">
          <strong>{batch.fileName}</strong>
          <span>
            {plural(batch.rowCount, "row")} &middot; {plural(batch.columnCount, "column")}
          </span>
        </div>
        <Link className="btn btn-secondary btn-small" href="/settings/import">
          Choose another file
        </Link>
      </div>

      {initial.limitedTo && (
        <Alert tone="info" icon={ICON.info} role="status">
          <p>
            You are a Manager.{" "}
            {initial.limitedTo.length > 0
              ? `You can import tasks for your assigned clients: ${joinNames(initial.limitedTo)}.`
              : "You are not assigned to any client yet, so no row can be imported. Ask an Admin to assign you."}
          </p>
        </Alert>
      )}

      {initial.saved && !saved && (
        <Alert tone="info" icon={ICON.info} role="status">
          <p>Your saved column choices are shown. Change them and continue to save again.</p>
        </Alert>
      )}

      {problems.titleMissing && (
        <Alert tone="danger" icon={ICON.warn}>
          <p>
            <strong>Choose a column for Title.</strong>
          </p>
          <p>
            Every task needs a title.{" "}
            <a
              href={`#imp-map-${Math.max(0, titleRow)}`}
              onClick={(event) => {
                event.preventDefault();
                document.getElementById(`imp-map-${Math.max(0, titleRow)}`)?.focus();
              }}
            >
              Go to the Title field
            </a>
          </p>
        </Alert>
      )}
      {problems.duplicates.length > 0 && (
        <Alert tone="danger" icon={ICON.warn}>
          {problems.duplicates.map((dup) => (
            <div key={dup.field}>
              <p>
                <strong>
                  {dup.columns.length === 2 ? "Two" : dup.columns.length} columns are matched to{" "}
                  {label(dup.field)}.
                </strong>
              </p>
              <p>
                {joinNames(dup.columns.map((c) => batch.headers[c]))}{" "}
                {dup.columns.length === 2 ? "both" : "all"} map to {label(dup.field)}. Choose one, or
                set the {dup.columns.length === 2 ? "other" : "others"} to Do not import.
              </p>
            </div>
          ))}
        </Alert>
      )}

      {failure && (
        <Alert tone="danger" icon={ICON.warn}>
          <p>
            <strong>
              {failure === "check" ? "We could not check your rows." : "We could not save your mapping."}
            </strong>
          </p>
          <p>Your column choices are kept. Nothing was imported.</p>
          <button
            className="btn btn-primary btn-small"
            type="button"
            onClick={() => (failure === "check" ? ask(current) : void save())}
          >
            Try again
          </button>
        </Alert>
      )}

      <h2 className="imp-h">1. Match columns</h2>
      <div className="imp-maplist" role="group" aria-label="Column mapping">
        {batch.headers.map((header, column) => {
          const suggestion = initial.suggestions[column];
          const field = mapping[column];
          const dup = dupOf(column);
          const bad = Boolean(dup) || titleRow === column;
          let note: React.ReactNode;
          if (dup) {
            const others = dup.columns.filter((c) => c !== column).map((c) => batch.headers[c]);
            note = (
              <span className="imp-err">
                <Icon path={ICON.warn} className="imp-err-ico" />
                {label(dup.field)} is also used by {joinNames(others)}.
              </span>
            );
          } else if (titleRow === column) {
            note = (
              <span className="imp-err">
                <Icon path={ICON.warn} className="imp-err-ico" />
                Title must come from a column. Pick one.
              </span>
            );
          } else if (field === "tags") {
            note = <span className="imp-ok">Split on commas</span>;
          } else if (field !== "" && field === suggestion.field) {
            note = (
              <span className="imp-ok">
                {suggestion.how === "name"
                  ? "Matched by name"
                  : `Matched: ${header} is the ${label(field)}`}
              </span>
            );
          } else if (field !== "") {
            note = <span className="imp-ok">Your choice</span>;
          } else if (suggestion.field !== "") {
            note = <span className="imp-mut">Not imported.</span>;
          } else {
            note = <span className="imp-mut">Not matched. Pick a field to bring it in.</span>;
          }
          return (
            <div className={`imp-maprow${bad ? " bad" : ""}`} key={column}>
              <div className="imp-src">
                <strong>{header}</strong>
                {batch.examples[column] && <span>e.g. {batch.examples[column]}</span>}
              </div>
              <div className="imp-arrow" aria-hidden="true">
                &rarr;
              </div>
              <div className="imp-sel">
                <select
                  id={`imp-map-${column}`}
                  aria-label={`Field for ${header}`}
                  value={field}
                  aria-invalid={bad || undefined}
                  disabled={saving}
                  onChange={(event) => choose(column, event.target.value as ImportField | "")}
                >
                  <option value="">Do not import</option>
                  {IMPORT_FIELDS.map((f) => (
                    <option key={f} value={f}>
                      {label(f)}
                    </option>
                  ))}
                </select>
              </div>
              <div className="imp-st">{note}</div>
            </div>
          );
        })}
      </div>

      {dateFields.length > 0 && preview?.ambiguous && (
        <>
          <Alert tone="warning" icon={ICON.info} role="status">
            <p>
              <strong>Some dates can be read two ways.</strong> For example 03/04/2027 is 3 April or
              4 March. Choose how the dates in {joinNames(dateFields.map((f) => label(f)))}{" "}
              {dateFields.length === 1 ? "are" : "are"} written.
            </p>
          </Alert>
          <fieldset className="imp-dates">
            <legend>
              Date order in {joinNames(dateFields.map((f) => `"${label(f)}"`))}
            </legend>
            {(
              [
                ["dmy", "Day / Month / Year (3 April 2027)"],
                ["mdy", "Month / Day / Year (March 4 2027)"],
              ] as const
            ).map(([value, text]) => (
              <label key={value}>
                <input
                  type="radio"
                  name="date-order"
                  checked={(dateOrder ?? "dmy") === value}
                  disabled={saving}
                  onChange={() => chooseOrder(value)}
                />{" "}
                {text}
              </label>
            ))}
            <p className="imp-hint">
              {(() => {
                const order = dateOrder ?? "dmy";
                const read = readDate(preview.ambiguous.example, order);
                return read.ok
                  ? `Example from your file: ${preview.ambiguous.example} will be read as ${showDay(read.iso).replace(/^0/, "")}.`
                  : "";
              })()}
            </p>
          </fieldset>
        </>
      )}

      <h2 className="imp-h imp-h2">2. Preview of resulting tasks</h2>
      {!usable && (
        <Alert tone="info" icon={ICON.info} role="status">
          <p>The preview appears once Title is mapped{problems.duplicates.length > 0 ? " and no field has two columns" : ""}.</p>
        </Alert>
      )}
      {usable && checking && (
        <div className="alert alert-info imp-alert" role="status">
          <span className="imp-spin" aria-hidden="true" />
          <div>
            <p>
              Checking {plural(batch.rowCount, "row")} against your clients, people and statuses...
            </p>
          </div>
        </div>
      )}
      {usable && !preview && !checking && !failure && (
        <p className="imp-hint">The preview is not available. Try again.</p>
      )}
      {usable && preview && (
        <div className="imp-previewbox" aria-busy={checking || undefined} data-checking={checking || undefined}>
          <PreviewView
            preview={preview}
            batchRows={batch.rowCount}
            filter={filter}
            setFilter={chooseFilter}
            setPage={goTo}
            fixes={fixes}
            setFix={setFix}
            options={initial.options}
            disabled={saving}
          />
        </div>
      )}

      {saved && (
        <Alert tone="info" icon={ICON.check} role="status">
          <p>
            <strong>Your mapping is saved.</strong> {plural(saved.ready, "row")} will be imported
            {saved.flagged > 0 ? ` and ${plural(saved.flagged, "row")} skipped` : ""}. Opening the
            next step...
          </p>
        </Alert>
      )}

      <div className="imp-bottom">
        <p role={saving ? "status" : undefined}>
          {saving
            ? "Saving your mapping..."
            : !usable
              ? problems.titleMissing
                ? "Continue is unavailable until Title is mapped."
                : "Continue is unavailable until each field has one column."
              : preview && ready === 0
                ? "Continue is unavailable because no row is ready."
                : "Nothing is created until you confirm on the next step."}
        </p>
        <Link
          className="btn btn-secondary"
          href="/settings/import"
          aria-disabled={saving || undefined}
          onClick={(event) => saving && event.preventDefault()}
        >
          Back
        </Link>
        <button
          className={`btn btn-primary${saving ? " busy" : ""}`}
          type="button"
          aria-disabled={blocked || Boolean(saved) || undefined}
          onClick={save}
        >
          {saving ? (
            <>
              <span className="imp-spin" aria-hidden="true" /> Saving...
            </>
          ) : (
            <>
              {!usable || !preview
                ? "Continue to run"
                : ready === 0
                  ? "Continue"
                  : `Continue with ${plural(ready, "row")}`}{" "}
              <Icon path={ICON.arrow} className="imp-btn-ico" />
            </>
          )}
        </button>
      </div>
    </div>
  );
}

function PreviewView({
  preview,
  batchRows,
  filter,
  setFilter,
  setPage,
  fixes,
  setFix,
  options,
  disabled,
}: {
  preview: Preview;
  batchRows: number;
  filter: RowFilter;
  setFilter: (filter: RowFilter) => void;
  setPage: (page: number) => void;
  fixes: Fix[];
  setFix: (kind: FixField, value: string, id: string) => void;
  options: MappingScreen["options"];
  disabled: boolean;
}) {
  const { summary } = preview;
  const flaggedCount = summary.flagged;
  const showChips = flaggedCount > 0 || summary.warnings > 0;
  const sorted = [
    ["all", `All ${summary.rows}`],
    ["flagged", `Flagged ${summary.flagged}`],
    ["ready", `Ready ${summary.ready}`],
    ["warnings", `Warnings ${summary.warnings}`],
  ] as const;
  const total =
    filter === "all"
      ? summary.rows
      : filter === "flagged"
        ? summary.flagged
        : filter === "ready"
          ? summary.ready
          : summary.warnings;
  const from = total === 0 ? 0 : (preview.page - 1) * IMPORT_PAGE_SIZE + 1;
  const to = from === 0 ? 0 : from + preview.rows.length - 1;
  const columns = preview.columns;
  // Fixes already made, which the grouped table must keep offering to undo.
  const groupKeys = new Set(preview.groups.map((g) => `${g.kind}\t${valueKey(g.value)}`));
  const applied = fixes.filter((f) => !groupKeys.has(`${f.field}\t${f.value}`));
  const showFixes = filter === "flagged" && (preview.groups.length > 0 || applied.length > 0);
  const choices = (kind: FixField) =>
    kind === "client" ? options.clients : kind === "person" ? options.people : options.statuses;

  return (
    <>
      <div className="imp-sumgrid" role="group" aria-label="Preview summary">
        <div className="imp-sum">
          <strong>{summary.rows.toLocaleString("en-US")}</strong>
          <span>rows read</span>
        </div>
        <div className="imp-sum g">
          <strong>{summary.ready.toLocaleString("en-US")}</strong>
          <span>ready to import</span>
        </div>
        <div className={`imp-sum${summary.flagged > 0 ? " r" : ""}`}>
          <strong>{summary.flagged.toLocaleString("en-US")}</strong>
          <span>flagged, will be skipped</span>
        </div>
        <div className={`imp-sum${summary.warnings > 0 ? " y" : ""}`}>
          <strong>{summary.warnings.toLocaleString("en-US")}</strong>
          <span>warnings, still imported</span>
        </div>
      </div>

      {summary.ready === 0 ? (
        <Alert tone="danger" icon={ICON.warn}>
          <p>
            <strong>
              None of the {plural(summary.rows, "row")} can be imported.
            </strong>
          </p>
          <p>
            {preview.commonest?.code === "client-unknown"
              ? "The most common problem is an unknown client. Check that the Client column is mapped to Client, or add the clients to the workspace first."
              : preview.commonest
                ? `The most common problem: ${preview.commonest.text}`
                : "Check the column choices above."}
          </p>
        </Alert>
      ) : summary.flagged > 0 ? (
        <Alert tone="warning" icon={ICON.info} role="status">
          <p>
            <strong>{plural(summary.flagged, "row")} will be skipped.</strong> You can continue and
            import the {summary.ready.toLocaleString("en-US")} ready{" "}
            {summary.ready === 1 ? "row" : "rows"}, or fix the file and upload it again. Skipped rows
            are listed in the report afterwards.
          </p>
        </Alert>
      ) : (
        <Alert tone="info" icon={ICON.check} role="status">
          <p>
            <strong>
              {summary.rows === 1
                ? "The row is ready to import."
                : `All ${summary.rows.toLocaleString("en-US")} rows are ready to import.`}
            </strong>
          </p>
        </Alert>
      )}

      {showChips && (
        <div className="imp-chips" role="group" aria-label="Filter rows">
          {sorted.map(([value, text]) => (
            <button
              key={value}
              type="button"
              className={`imp-chip${filter === value ? " on" : ""}`}
              aria-pressed={filter === value}
              onClick={() => setFilter(value)}
            >
              {text}
            </button>
          ))}
        </div>
      )}

      {showFixes && (
        <section className="imp-fixes" aria-labelledby="imp-fixes-h">
          <h3 id="imp-fixes-h">Unknown values</h3>
          <div className="imp-scroll" role="region" aria-label="Unknown values" tabIndex={0}>
            <table className="imp-table" style={{ minWidth: 0 }}>
              <thead>
                <tr>
                  <th>Field</th>
                  <th>Value in your file</th>
                  <th className="rn" style={{ width: "auto" }}>
                    Rows
                  </th>
                  <th>Use instead</th>
                </tr>
              </thead>
              <tbody>
                {preview.groups.map((g) => (
                  <tr key={`${g.kind}-${g.value}`}>
                    <td>{FIX_LABEL[g.kind]}</td>
                    <td>{g.value}</td>
                    <td className="rn">{g.rows}</td>
                    <td>
                      <FixSelect
                        kind={g.kind}
                        value={g.value}
                        selected=""
                        choices={choices(g.kind)}
                        setFix={setFix}
                        disabled={disabled}
                      />
                    </td>
                  </tr>
                ))}
                {applied.map((f) => (
                  <tr key={`${f.field}-${f.value}`}>
                    <td>{FIX_LABEL[f.field]}</td>
                    <td>{f.value}</td>
                    <td className="rn">fixed</td>
                    <td>
                      <FixSelect
                        kind={f.field}
                        value={f.value}
                        selected={f.id}
                        choices={choices(f.field)}
                        setFix={setFix}
                        disabled={disabled}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="imp-hint">
            Choosing a value fixes every row that has it, for this import only. It does not rename
            anything in your workspace.
          </p>
        </section>
      )}

      {preview.rows.length === 0 ? (
        <p className="imp-hint">No rows match this filter.</p>
      ) : (
        <>
          <div className="imp-scroll imp-wide" role="region" aria-label="Preview of resulting tasks" tabIndex={0}>
            <table className="imp-table">
              <thead>
                <tr>
                  <th className="rn">Row</th>
                  {columns.map((field) => (
                    <th key={field}>{FIELD_LABELS[field]}</th>
                  ))}
                  <th className="wrap">Problem</th>
                </tr>
              </thead>
              <tbody>
                {preview.rows.map((row) => (
                  <tr
                    key={row.rowNumber}
                    className={row.state === "flagged" ? "imp-flag" : row.state === "warning" ? "imp-warnrow" : undefined}
                  >
                    <td className="rn">{row.rowNumber}</td>
                    {columns.map((field) => {
                      const problem = row.problems.find((p) => p.field === field);
                      return (
                        <td
                          key={field}
                          className={problem ? (problem.level === "flag" ? "cellbad" : "cellwarn") : undefined}
                        >
                          {row.shown[field] ?? ""}
                        </td>
                      );
                    })}
                    <td className="wrap">
                      {row.problems.length === 0 ? (
                        <span className="imp-badge">Ready</span>
                      ) : (
                        row.problems.map((p, i) => (
                          <span key={i} className={`imp-why${p.level === "warn" ? " w" : ""}`}>
                            {p.text}
                          </span>
                        ))
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="imp-rcards">
            {preview.rows.map((row) => (
              <div
                key={row.rowNumber}
                className={`imp-rcard${row.state === "flagged" ? " imp-flag" : row.state === "warning" ? " imp-warnrow" : ""}`}
              >
                <strong>
                  Row {row.rowNumber}: {row.shown.title ?? ""}
                </strong>
                {columns
                  .filter((f) => f !== "title" && row.shown[f])
                  .map((f) => `${FIELD_LABELS[f]}: ${row.shown[f]}`)
                  .join(" \u00b7 ")}
                {row.problems.length === 0 ? (
                  <span className="imp-badge">Ready</span>
                ) : (
                  row.problems.map((p, i) => (
                    <span key={i} className={`imp-why${p.level === "warn" ? " w" : ""}`}>
                      {p.text}
                    </span>
                  ))
                )}
              </div>
            ))}
          </div>
        </>
      )}

      <p className="imp-hint" aria-live="polite">
        {total === 0
          ? `Showing 0 of ${plural(batchRows, "row")}.`
          : `Showing ${from} to ${to} of ${total.toLocaleString("en-US")} ${total === 1 ? "row" : "rows"}.`}{" "}
        Tasks created by an import are marked with the source &quot;import&quot;.
      </p>
      {preview.pages > 1 && (
        <nav className="imp-pager" aria-label="Preview pages">
          <button
            className="btn btn-secondary btn-small"
            type="button"
            disabled={preview.page <= 1}
            onClick={() => setPage(preview.page - 1)}
          >
            Previous page
          </button>
          <span>
            Page {preview.page} of {preview.pages}
          </span>
          <button
            className="btn btn-secondary btn-small"
            type="button"
            disabled={preview.page >= preview.pages}
            onClick={() => setPage(preview.page + 1)}
          >
            Next page
          </button>
        </nav>
      )}
    </>
  );
}

function FixSelect({
  kind,
  value,
  selected,
  choices,
  setFix,
  disabled,
}: {
  kind: FixField;
  value: string;
  selected: string;
  choices: { id: string; name: string }[];
  setFix: (kind: FixField, value: string, id: string) => void;
  disabled: boolean;
}) {
  return (
    <select
      aria-label={`Use instead of ${value}`}
      value={selected}
      disabled={disabled}
      onChange={(event) => setFix(kind, value, event.target.value)}
    >
      <option value="">
        {kind === "client" ? "Choose a client" : kind === "person" ? "Choose a person" : "Choose a status"}
      </option>
      {choices.map((choice) => (
        <option key={choice.id} value={choice.id}>
          {choice.name}
        </option>
      ))}
    </select>
  );
}
