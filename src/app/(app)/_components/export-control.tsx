"use client";

// The Export control of a task list (E09 S78 mockup): a menu of file formats in
// the page header, and under it the notices of an export (preparing, too many
// rows, error) and a toast when the file is ready. It asks `/api/export` for the
// view the page shows (the same query), so the file holds what the list holds.
// S79 adds "pdf" to FORMATS here and to the route. Shown to Admins and Managers
// only: the page decides, and the route refuses anyone else again.
import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { createPortal } from "react-dom";
import {
  EXPORT_CAP,
  FORMAT_FILES,
  overCap,
  type ExportFormat,
} from "@/lib/export-file";
import { Alert, Icon, ICON } from "../settings/import/import-ui";

/** The id of the element after the page header where notices appear. */
export const EXPORT_NOTICES_ID = "export-notices";
/** The id of the hint an empty view's disabled Export is described by. */
export const EXPORT_WHY_ID = "export-why";

const FORMATS: { id: ExportFormat; hint: string }[] = [
  { id: "csv", hint: ".csv, opens in any spreadsheet or tool" },
  { id: "xlsx", hint: ".xlsx workbook, one sheet" },
  { id: "pdf", hint: ".pdf, a readable copy to share" },
];

type Phase =
  | { kind: "idle" }
  | { kind: "confirm"; format: ExportFormat }
  | { kind: "busy"; format: ExportFormat }
  | { kind: "error"; format: ExportFormat };

interface Ready {
  name: string;
  count: number;
  url: string;
}

const plural = (n: number) =>
  `${n.toLocaleString("en-US")} ${n === 1 ? "task" : "tasks"}`;

/** The file name the server chose, from its Content-Disposition. */
function fileNameOf(response: Response, format: ExportFormat): string {
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(
    response.headers.get("content-disposition") ?? "",
  );
  try {
    if (encoded) return decodeURIComponent(encoded[1]);
  } catch {
    // Fall through to a plain name.
  }
  return `tasks.${FORMAT_FILES[format].extension}`;
}

export function ExportControl({
  query,
  total,
}: {
  /** The page's query as the address spells it (filters, saved view, order). */
  query: string;
  /** How many tasks the view holds. */
  total: number;
}) {
  const [open, setOpen] = useState(false);
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [ready, setReady] = useState<Ready | null>(null);
  const [paused, setPaused] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLUListElement>(null);
  const run = useRef(0);
  const urls = useRef<string[]>([]);
  const menuId = useId();
  const empty = total === 0;
  const busy = phase.kind === "busy";

  // Pages going away: no answer may start a download, and blobs are let go.
  useEffect(() => {
    const list = urls.current;
    const turns = run;
    return () => {
      turns.current++;
      for (const url of list) URL.revokeObjectURL(url);
    };
  }, []);

  // The menu closes on a click elsewhere.
  useEffect(() => {
    if (!open) return;
    const away = (event: MouseEvent) => {
      if (!wrap.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, [open]);

  useEffect(() => {
    if (open) menu.current?.querySelector<HTMLElement>("button")?.focus();
  }, [open]);

  // The toast fades after 8 seconds, and stays while it has focus or the pointer.
  useEffect(() => {
    if (!ready || paused) return;
    const timer = setTimeout(() => setReady(null), 8000);
    return () => clearTimeout(timer);
  }, [ready, paused]);

  async function start(format: ExportFormat, confirmed: boolean) {
    setOpen(false);
    if (!confirmed && overCap(total)) {
      setPhase({ kind: "confirm", format });
      return;
    }
    const turn = ++run.current;
    setPhase({ kind: "busy", format });
    setReady(null);
    try {
      const params = new URLSearchParams(query);
      params.set("format", format);
      const response = await fetch(`/api/export?${params.toString()}`, {
        credentials: "same-origin",
        cache: "no-store",
      });
      if (!response.ok) throw new Error(`export ${response.status}`);
      const blob = await response.blob();
      if (turn !== run.current) return;
      const name = fileNameOf(response, format);
      const count = Number(response.headers.get("x-export-rows"));
      const url = URL.createObjectURL(blob);
      urls.current.push(url);
      const link = document.createElement("a");
      link.href = url;
      link.download = name;
      document.body.append(link);
      link.click();
      link.remove();
      setReady({
        name,
        count: Number.isFinite(count) ? count : Math.min(total, EXPORT_CAP),
        url,
      });
      setPhase({ kind: "idle" });
    } catch {
      if (turn !== run.current) return;
      setPhase({ kind: "error", format });
    }
  }

  function onMenuKey(event: ReactKeyboardEvent) {
    const items = [
      ...(menu.current?.querySelectorAll<HTMLElement>("button") ?? []),
    ];
    const at = items.indexOf(document.activeElement as HTMLElement);
    if (event.key === "Escape") {
      event.preventDefault();
      setOpen(false);
      button.current?.focus();
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      items[(at + 1) % items.length]?.focus();
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      items[(at - 1 + items.length) % items.length]?.focus();
    } else if (event.key === "Tab") {
      setOpen(false);
    }
  }

  const shown = Math.min(total, EXPORT_CAP);
  // A notice only exists after a press, so this runs in the browser; the page
  // keeps an empty element for it after the header.
  const slot =
    phase.kind !== "idle" && typeof document !== "undefined"
      ? document.getElementById(EXPORT_NOTICES_ID)
      : null;
  const notices = (
    <>
      {phase.kind === "busy" && (
        <Alert tone="info" icon={ICON.info} role="status">
          <p>
            <strong>
              Preparing your {FORMAT_FILES[phase.format].label} file...
            </strong>
          </p>
          <p>
            Collecting {plural(shown)} from this view. This usually takes a few
            seconds.
          </p>
        </Alert>
      )}
      {phase.kind === "confirm" && (
        <Alert tone="warning" icon={ICON.warn}>
          <p>
            <strong>
              This view has {total.toLocaleString("en-US")} tasks. Exports
              include the first {EXPORT_CAP.toLocaleString("en-US")}.
            </strong>
          </p>
          <p>
            They are in the same order as the list. Add filters, for example a
            client or a date range, to export the rest in parts.
          </p>
          <div className="exp-acts">
            <button
              className="btn btn-primary btn-small"
              type="button"
              onClick={() => void start(phase.format, true)}
            >
              Export first {EXPORT_CAP.toLocaleString("en-US")}
            </button>
            <button
              className="btn btn-secondary btn-small"
              type="button"
              onClick={() => {
                setPhase({ kind: "idle" });
                button.current?.focus();
              }}
            >
              Cancel
            </button>
          </div>
        </Alert>
      )}
      {phase.kind === "error" && (
        <Alert tone="danger" icon={ICON.warn}>
          <p>
            <strong>The export did not finish.</strong>
          </p>
          <p>
            Nothing was downloaded. Your filters are unchanged. Check your
            connection and try again.
          </p>
          <div className="exp-acts">
            <button
              className="btn btn-primary btn-small"
              type="button"
              onClick={() => void start(phase.format, true)}
            >
              Try again
            </button>
            <button
              className="btn btn-secondary btn-small"
              type="button"
              onClick={() => {
                setPhase({ kind: "idle" });
                button.current?.focus();
              }}
            >
              Dismiss
            </button>
          </div>
        </Alert>
      )}
    </>
  );

  return (
    <div className="exp-wrap" ref={wrap}>
      <button
        ref={button}
        className="btn btn-secondary exp-btn"
        type="button"
        aria-haspopup={empty ? undefined : "menu"}
        aria-expanded={empty ? undefined : open}
        aria-controls={empty || !open ? undefined : menuId}
        aria-disabled={empty || busy}
        aria-busy={busy || undefined}
        aria-describedby={empty ? EXPORT_WHY_ID : undefined}
        onClick={() => {
          if (empty || busy) return;
          setOpen((now) => !now);
        }}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" && !empty && !busy) {
            event.preventDefault();
            setOpen(true);
          }
        }}
      >
        {busy ? (
          <>
            <span className="imp-spin" aria-hidden="true" /> Preparing export...
          </>
        ) : (
          <>
            <Icon path={ICON.down} className="aico exp-ico" /> Export{" "}
            {!empty && <span aria-hidden="true">&#9662;</span>}
          </>
        )}
      </button>
      {open && (
        <ul
          className="exp-menu"
          id={menuId}
          role="menu"
          aria-label="Export this view"
          ref={menu}
          onKeyDown={onMenuKey}
        >
          {FORMATS.map(({ id, hint }) => (
            <li key={id} role="none">
              <button
                type="button"
                role="menuitem"
                className="exp-item"
                onClick={() => void start(id, false)}
              >
                <span>{FORMAT_FILES[id].label}</span>
                <small>{hint}</small>
              </button>
            </li>
          ))}
          <li role="none" className="exp-foot">
            {overCap(total)
              ? `Exports the first ${EXPORT_CAP.toLocaleString("en-US")} of ${plural(total)} in this view with the filters shown. Custom fields are not included.`
              : `Exports the ${plural(total)} in this view with the filters shown. Custom fields are not included.`}
          </li>
        </ul>
      )}
      {slot ? createPortal(notices, slot) : notices}
      {ready && (
        <div
          className="imp-toast"
          role="status"
          onMouseEnter={() => setPaused(true)}
          onMouseLeave={() => setPaused(false)}
          onFocus={() => setPaused(true)}
          onBlur={() => setPaused(false)}
        >
          <Icon path={ICON.check} />
          <span>
            {ready.name} downloaded ({plural(ready.count)}).{" "}
            <a className="exp-again" href={ready.url} download={ready.name}>
              Download again
            </a>
          </span>
        </div>
      )}
    </div>
  );
}
