"use client";

// The Kanban board (S55 mockup): one column per workspace status, in workspace
// order, each with its full total and up to 50 cards, then "Show 50 more" for
// that column only. A card moves by its Actions menu (a popover on desktop, a
// bottom sheet on phones, the only way by keyboard) or, on a desktop with a
// mouse, by dragging it to another column. The move is the task page's own
// status change; a refusal leaves the card where it was, with the reason.
import Link from "next/link";
import { unstable_rethrow, useRouter } from "next/navigation";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type KeyboardEvent,
  type RefObject,
} from "react";
import {
  appendCards,
  boardSummary,
  COLUMN_PAGE,
  placeCard,
  refusalText,
  WATCH_ONLY,
} from "@/lib/kanban";
import { openWords } from "@/lib/subtasks";
import { PRIORITY_LABELS } from "@/lib/task";
import { APPROVAL_STATE_LABELS } from "@/lib/task-filters";
import type { KanbanCard, KanbanColumn } from "@/server/work/kanban";
import { loadColumn, moveCard } from "./actions";
import { RepeatMarker } from "./repeat-marker";
import { SubtaskMarker, SubtaskProgress } from "./subtask-marker";

type More = "idle" | "loading" | "failed";
interface Column extends KanbanColumn {
  more: More;
}
type Note = { tone: "ok" | "bad"; text: string };
type Notice = { tone: "info" | "danger"; text: string } | null;

// Dragging is for a wide screen with a mouse; phones and touch use the menu.
const DRAG_MEDIA = "(min-width: 761px) and (hover: hover) and (pointer: fine)";
const SHEET_MEDIA = "(max-width: 760px)";

function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (changed) => {
      const list = window.matchMedia(query);
      list.addEventListener("change", changed);
      return () => list.removeEventListener("change", changed);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");

const fresh = (columns: KanbanColumn[]): Column[] =>
  columns.map((column) => ({ ...column, more: "idle" }));

function without<T>(record: Record<string, T>, key: string): Record<string, T> {
  const rest = { ...record };
  delete rest[key];
  return rest;
}

export function KanbanBoard({
  viewerId,
  columns: initial,
  search,
  level = 2,
}: {
  viewerId: string;
  /** As the server rendered them. A newer set replaces whatever was changed here. */
  columns: KanbanColumn[];
  /** The address's query string: "Show 50 more" reads the same filters. */
  search: string;
  /** The heading level of a column name. */
  level?: 2 | 3;
}) {
  const router = useRouter();
  const [local, setLocal] = useState<{
    from: KanbanColumn[];
    columns: Column[];
  } | null>(null);
  const columns = local?.from === initial ? local.columns : fresh(initial);
  const change = (update: (now: Column[]) => Column[]) =>
    setLocal((was) => ({
      from: initial,
      columns: update(was?.from === initial ? was.columns : fresh(initial)),
    }));

  const [saving, setSaving] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState<Record<string, Note>>({});
  const [flash, setFlash] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [drag, setDrag] = useState<{ key: string; from: string } | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [inView, setInView] = useState(0);
  const canDrag = useMedia(DRAG_MEDIA);
  const board = useRef<HTMLDivElement>(null);

  const total = columns.reduce((sum, column) => sum + column.total, 0);

  async function move(card: KanbanCard, fromId: string, toId: string) {
    if (fromId === toId || saving[card.key]) return;
    const to = columns.find((column) => column.id === toId);
    if (!to) return;
    setSaving((now) => ({ ...now, [card.key]: to.name }));
    setNotes((now) => without(now, card.key));
    setFlash(null);
    let outcome: string;
    let name = to.name;
    // How many open subtasks a refused completion lists (E08 S64).
    let open = 0;
    try {
      const result = await moveCard(viewerId, card.key, toId, card.version);
      if (result.status === "stale") return window.location.reload();
      outcome = result.status;
      if (result.status === "ok") name = result.name;
      if (result.status === "open-subtasks") open = result.open.length;
    } catch (error) {
      unstable_rethrow(error); // The redirect to sign in.
      outcome = "failed";
    }
    setSaving((now) => without(now, card.key));
    if (outcome === "ok") {
      const moved: KanbanCard = {
        ...card,
        version: card.version + 1,
        status: { name, category: to.category },
        overdue:
          card.overdue && to.category !== "DONE" && to.category !== "PARKED",
      };
      change((now) =>
        now.map((column) =>
          column.id === fromId
            ? {
                ...column,
                total: column.total - 1,
                cards: column.cards.filter((one) => one.key !== card.key),
              }
            : column.id === toId
              ? {
                  ...column,
                  total: column.total + 1,
                  cards: placeCard(column.cards, moved),
                }
              : column,
        ),
      );
      setNotes((now) => ({
        ...now,
        [card.key]: { tone: "ok", text: `Moved to ${name}` },
      }));
      setFlash(card.key);
      setNotice({ tone: "info", text: `${card.key} moved to ${name}.` });
      return;
    }
    // Refused or failed: the card stays where it was, with the reason.
    setNotes((now) => ({
      ...now,
      [card.key]: {
        tone: "bad",
        text: refusalText(outcome, card.key, to.name, open),
      },
    }));
    setNotice({
      tone: "danger",
      text:
        outcome === "open-subtasks"
          ? `${card.key} stays ${card.status.name}: ${openWords(open)}.`
          : `${card.key} was not moved. Nothing was changed.`,
    });
    // Someone else changed it: show where it is now.
    if (outcome === "changed") router.refresh();
  }

  async function showMore(column: Column) {
    const id = column.id;
    change((now) =>
      now.map((one) => (one.id === id ? { ...one, more: "loading" } : one)),
    );
    let next: More = "failed";
    let found: { total: number; cards: KanbanCard[] } | null = null;
    try {
      const result = await loadColumn(viewerId, search, id, column.cards.length);
      if (result.status === "stale") return window.location.reload();
      if (result.status === "ok") {
        found = result;
        next = "idle";
      }
    } catch (error) {
      unstable_rethrow(error);
    }
    change((now) =>
      now.map((one) =>
        one.id !== id
          ? one
          : found
            ? {
                ...one,
                more: next,
                total: found.total,
                cards: appendCards(one.cards, found.cards),
              }
            : { ...one, more: next },
      ),
    );
  }

  // Phones: the chip of the column in view.
  function scrolled() {
    const element = board.current;
    if (!element) return;
    const cols = Array.from(element.querySelectorAll<HTMLElement>(".kcol"));
    const left = element.scrollLeft;
    let best = 0;
    cols.forEach((col, index) => {
      if (
        Math.abs(col.offsetLeft - element.offsetLeft - left) <
        Math.abs(cols[best].offsetLeft - element.offsetLeft - left)
      ) {
        best = index;
      }
    });
    setInView(best);
  }

  function jump(index: number) {
    const element = board.current;
    const col = element?.querySelectorAll<HTMLElement>(".kcol")[index];
    if (!element || !col) return;
    element.scrollTo({ left: col.offsetLeft - element.offsetLeft - 16 });
    setInView(index);
  }

  return (
    <div className="kb">
      <div className="kb-notice" aria-live="polite">
        {notice && (
          <div
            className={`alert alert-${notice.tone}`}
            data-testid="board-notice"
          >
            {notice.text}
          </div>
        )}
      </div>
      <p className="kb-sum">{boardSummary(total, columns.length)}</p>
      <nav className="chipstrip" aria-label="Columns">
        {columns.map((column, index) => (
          <button
            key={column.id}
            type="button"
            aria-current={index === inView ? "true" : undefined}
            onClick={() => jump(index)}
          >
            {column.name} <span>{column.total}</span>
          </button>
        ))}
      </nav>
      <p className="scrollhint">
        <span>Columns follow your workspace status order.</span>
        <span>
          Scroll sideways for the rest, or use the keyboard: focus the board and
          press the arrow keys.
        </span>
      </p>
      <div
        className="board"
        ref={board}
        role="region"
        aria-label="Kanban board"
        tabIndex={0}
        onScroll={scrolled}
      >
        {columns.map((column) => (
          <ColumnView
            key={column.id}
            column={column}
            level={level}
            canDrag={canDrag}
            drag={drag}
            over={over === column.id}
            saving={saving}
            notes={notes}
            flash={flash}
            menuFor={menuFor}
            columns={columns}
            onMenu={setMenuFor}
            onMove={(card, toId) => void move(card, column.id, toId)}
            onMore={() => void showMore(column)}
            onDragStart={(key) => setDrag({ key, from: column.id })}
            onDragEnd={() => {
              setDrag(null);
              setOver(null);
            }}
            onOver={(on) =>
              setOver((was) => (on ? column.id : was === column.id ? null : was))
            }
            onDrop={() => {
              const from = drag
                ? columns.find((one) => one.id === drag.from)
                : null;
              const card = from?.cards.find((one) => one.key === drag?.key);
              setDrag(null);
              setOver(null);
              if (from && card) void move(card, from.id, column.id);
            }}
          />
        ))}
      </div>
    </div>
  );
}

function ColumnView({
  column,
  level,
  canDrag,
  drag,
  over,
  saving,
  notes,
  flash,
  menuFor,
  columns,
  onMenu,
  onMove,
  onMore,
  onDragStart,
  onDragEnd,
  onOver,
  onDrop,
}: {
  column: Column;
  level: 2 | 3;
  canDrag: boolean;
  drag: { key: string; from: string } | null;
  over: boolean;
  saving: Record<string, string>;
  notes: Record<string, Note>;
  flash: string | null;
  menuFor: string | null;
  columns: Column[];
  onMenu: (key: string | null) => void;
  onMove: (card: KanbanCard, toId: string) => void;
  onMore: () => void;
  onDragStart: (key: string) => void;
  onDragEnd: () => void;
  onOver: (on: boolean) => void;
  onDrop: () => void;
}) {
  const headingId = useId();
  const Heading = level === 2 ? "h2" : "h3";
  const target = drag !== null && drag.from !== column.id;
  const left = column.total - column.cards.length;
  // A parent with open subtasks is refused by a Done column (E08 S64): said in
  // words while it is dragged. The server decides; a drop still asks it.
  const dragged = drag
    ? columns
        .find((one) => one.id === drag.from)
        ?.cards.find((card) => card.key === drag.key)
    : undefined;
  const refuses =
    target && column.category === "DONE" && hasOpenSubtasks(dragged);
  return (
    <section
      className={`col kcol${target && over ? " drop" : ""}${refuses ? " badrop" : ""}`}
      aria-labelledby={headingId}
      data-status={column.name}
      onDragOver={(event) => {
        if (!target) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        if (!over) onOver(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          onOver(false);
        }
      }}
      onDrop={(event) => {
        if (!target) return;
        event.preventDefault();
        onDrop();
      }}
    >
      <div className="colhead">
        <Heading id={headingId}>{column.name}</Heading>
        <span
          className="gcount"
          aria-label={`${column.total} ${column.total === 1 ? "task" : "tasks"}`}
        >
          {column.total}
        </span>
      </div>
      {refuses && dragged ? (
        <p className="droptext">
          Can&apos;t drop here: {dragged.key} has open subtasks
        </p>
      ) : (
        target &&
        over && <p className="droptext">Drop here to move to {column.name}</p>
      )}
      {column.cards.length === 0 ? (
        <p className="colempty">No tasks in this status</p>
      ) : (
        <ul className="cards">
          {column.cards.map((card) => (
            <CardView
              key={card.key}
              card={card}
              columnId={column.id}
              columns={columns}
              draggable={canDrag && card.movable && !saving[card.key]}
              dragging={drag?.key === card.key}
              saving={saving[card.key] ?? null}
              note={notes[card.key] ?? null}
              flash={flash === card.key}
              open={menuFor === card.key}
              onMenu={(open) => onMenu(open ? card.key : null)}
              onMove={(toId) => onMove(card, toId)}
              onDragStart={() => onDragStart(card.key)}
              onDragEnd={onDragEnd}
            />
          ))}
        </ul>
      )}
      {left > 0 && (
        <div className="colmore">
          <p>
            Showing {column.cards.length} of {column.total}
          </p>
          {column.more === "failed" && (
            <div className="alert alert-danger" role="alert">
              We could not load more cards. The cards above are unchanged.
            </div>
          )}
          <button
            type="button"
            className="btn btn-secondary"
            disabled={column.more === "loading"}
            onClick={onMore}
          >
            {column.more === "loading" ? (
              <>
                <span className="tg-spin" aria-hidden="true" />
                Loading more…
              </>
            ) : column.more === "failed" ? (
              "Try again"
            ) : (
              `Show ${Math.min(COLUMN_PAGE, left)} more`
            )}
          </button>
        </div>
      )}
    </section>
  );
}

/** A parent with subtasks that are not Done (what a Done column refuses). */
const hasOpenSubtasks = (card: KanbanCard | undefined) =>
  !!card?.subtasks &&
  card.subtasks.total > card.subtasks.done &&
  // Already Done: moving between Done statuses completes nothing new.
  card.status.category !== "DONE";

const Dots = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
    <circle cx="12" cy="5" r="2" fill="currentColor" />
    <circle cx="12" cy="12" r="2" fill="currentColor" />
    <circle cx="12" cy="19" r="2" fill="currentColor" />
  </svg>
);

const Tick = () => (
  <svg
    width="16"
    height="16"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="3"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="m5 12.5 4.5 4.5L19 7" />
  </svg>
);

const Warn = () => (
  <svg
    width="16"
    height="16"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M12 3 2 21h20L12 3Z" />
    <path d="M12 10v5M12 18h.01" />
  </svg>
);

function CardView({
  card,
  columnId,
  columns,
  draggable,
  dragging,
  saving,
  note,
  flash,
  open,
  onMenu,
  onMove,
  onDragStart,
  onDragEnd,
}: {
  card: KanbanCard;
  columnId: string;
  columns: Column[];
  draggable: boolean;
  dragging: boolean;
  saving: string | null;
  note: Note | null;
  flash: boolean;
  open: boolean;
  onMenu: (open: boolean) => void;
  onMove: (toId: string) => void;
  onDragStart: () => void;
  onDragEnd: () => void;
}) {
  const button = useRef<HTMLButtonElement>(null);
  const classes = ["kcard"];
  if (dragging) classes.push("ghostc");
  if (saving) classes.push("saving");
  if (flash) classes.push("flash");
  if (note?.tone === "bad") classes.push("refused");
  return (
    <li
      className={classes.join(" ")}
      data-key={card.key}
      draggable={draggable || undefined}
      aria-busy={saving ? true : undefined}
      onDragStart={(event) => {
        event.dataTransfer.setData("text/plain", card.key);
        event.dataTransfer.effectAllowed = "move";
        onDragStart();
      }}
      onDragEnd={onDragEnd}
    >
      <div className="khead">
        <span className="tid">{card.key}</span>
        <button
          ref={button}
          type="button"
          className="kmenu-btn"
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label={`Actions for ${card.key}`}
          disabled={saving !== null}
          onClick={() => onMenu(!open)}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown" && !open) {
              event.preventDefault();
              onMenu(true);
            }
          }}
        >
          <Dots />
        </button>
      </div>
      <Link className="ktitle" href={`/tasks/${card.key}`} draggable={false}>
        {card.title}
      </Link>
      {card.parentKey && <SubtaskMarker parentKey={card.parentKey} />}
      <div className="kmeta">
        {card.client ?? "No client"} / {card.project ?? "No project"}
      </div>
      {card.subtasks && <SubtaskProgress short subtasks={card.subtasks} />}
      {card.repeat && <RepeatMarker repeat={card.repeat} />}
      {(card.tags.length > 0 || card.watching) && (
        <ul className="ttags" aria-label="Tags">
          {card.watching && (
            <li className="badge plain watching">Watching</li>
          )}
          {card.tags.map((tag) => (
            <li key={tag} className="ttag">
              {tag}
            </li>
          ))}
        </ul>
      )}
      <div className="kfoot">
        <span className="who-row">
          <span className="av" aria-hidden="true">
            {initials(card.owner)}
          </span>
          <span className="kowner">{card.owner}</span>
        </span>
        <span
          className={card.priority === "URGENT" ? "kpri urgent" : "kpri"}
        >
          {PRIORITY_LABELS[card.priority]}
        </span>
        {card.approval !== "NONE" && (
          <span className={card.approval === "PENDING" ? "pill waiting" : "pill"}>
            Approval {APPROVAL_STATE_LABELS[card.approval].toLowerCase()}
          </span>
        )}
        <span className={card.overdue ? "due over" : "due"}>
          {card.due ?? "No due date"}
          {card.overdue && <strong> overdue</strong>}
        </span>
      </div>
      {saving && (
        <p className="kmsg wait" role="status">
          <span className="tg-spin" aria-hidden="true" />
          Moving to {saving}
        </p>
      )}
      {!saving && note && (
        <p
          className={`kmsg ${note.tone}`}
          role={note.tone === "bad" ? "alert" : "status"}
        >
          {note.tone === "bad" ? <Warn /> : <Tick />}
          {note.text}
        </p>
      )}
      {open && (
        <CardMenu
          card={card}
          columnId={columnId}
          columns={columns}
          anchor={button}
          onClose={(focus) => {
            onMenu(false);
            if (focus) button.current?.focus();
          }}
          onMove={(toId) => {
            onMenu(false);
            button.current?.focus();
            onMove(toId);
          }}
        />
      )}
    </li>
  );
}

/** Puts a popover under its button (above it if there is no room), on screen. */
function placeMenu(menu: HTMLElement | null, button: HTMLElement | null) {
  const box = button?.getBoundingClientRect();
  if (!menu || !box) return;
  const width = menu.offsetWidth;
  const height = menu.offsetHeight;
  const room = document.documentElement.clientWidth - 8;
  const left = Math.max(8, Math.min(box.right - width, room - width));
  const below = box.bottom + 4;
  const top =
    below + height > window.innerHeight - 8 && box.top - height - 4 > 8
      ? box.top - height - 4
      : below;
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;
  menu.style.visibility = "visible";
}

function CardMenu({
  card,
  columnId,
  columns,
  anchor,
  onClose,
  onMove,
}: {
  card: KanbanCard;
  columnId: string;
  columns: Column[];
  anchor: RefObject<HTMLButtonElement | null>;
  onClose: (focus: boolean) => void;
  onMove: (toId: string) => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const [sheet] = useState(() => window.matchMedia(SHEET_MEDIA).matches);
  // A Done status is not offered to a parent with open subtasks (E08 S64).
  const refusedDone = hasOpenSubtasks(card)
    ? columns.find(
        (column) => column.category === "DONE" && column.id !== columnId,
      )
    : undefined;
  // Placed once its size is known (below); hidden until then.
  const start: CSSProperties | undefined = sheet
    ? undefined
    : { position: "fixed", left: 0, top: 0, visibility: "hidden" };

  const items = () =>
    Array.from(
      root.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [],
    );

  // A popover under its button, kept on screen; on phones a bottom sheet.
  useLayoutEffect(() => {
    if (!sheet) placeMenu(root.current, anchor.current);
  }, [sheet, anchor]);

  // Focus goes to the first status it can move to.
  useEffect(() => {
    const all = items();
    // Without scrolling: the board would scroll to a menu fixed on screen.
    (all.find((item) => item.getAttribute("aria-disabled") !== "true") ??
      all[0])?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    const away = (event: MouseEvent) => {
      if (
        !root.current?.contains(event.target as Node) &&
        !anchor.current?.contains(event.target as Node)
      ) {
        onClose(false);
      }
    };
    // A popover fixed in place follows its card when the page or the board
    // scrolls.
    const scroll = () => {
      if (!sheet) placeMenu(root.current, anchor.current);
    };
    document.addEventListener("mousedown", away);
    window.addEventListener("scroll", scroll, true);
    window.addEventListener("resize", scroll);
    return () => {
      document.removeEventListener("mousedown", away);
      window.removeEventListener("scroll", scroll, true);
      window.removeEventListener("resize", scroll);
    };
  }, [onClose, anchor, sheet]);

  function keys(event: KeyboardEvent) {
    const all = items();
    const at = all.indexOf(document.activeElement as HTMLElement);
    const go = (to: number) => {
      event.preventDefault();
      all[(to + all.length) % all.length]?.focus({ preventScroll: !sheet });
    };
    if (event.key === "ArrowDown") go(at + 1);
    else if (event.key === "ArrowUp") go(at - 1);
    else if (event.key === "Home") go(0);
    else if (event.key === "End") go(all.length - 1);
    else if (event.key === "Escape") {
      event.preventDefault();
      onClose(true);
    } else if (event.key === "Tab") onClose(false);
  }

  return (
    <>
      {sheet && (
        <div className="kscrim" aria-hidden="true" onClick={() => onClose(true)} />
      )}
      <div
        ref={root}
        className={sheet ? "kmenu sheet" : "kmenu"}
        style={start}
        role="menu"
        aria-labelledby={titleId}
        onKeyDown={keys}
      >
        <div className="kmenu-head">
          <p className="lh" id={titleId}>
            {sheet ? `Move ${card.key}` : "Move to"}
          </p>
          {sheet && (
            <>
              <p className="kmenu-title">{card.title}</p>
              <button
                type="button"
                className="btn btn-secondary btn-small"
                onClick={() => onClose(true)}
              >
                Close
              </button>
            </>
          )}
        </div>
        {refusedDone && (
          <div className="alert alert-warning" role="alert">
            {refusedDone.name} isn&apos;t available: {card.key} has{" "}
            {card.subtasks!.total - card.subtasks!.done} open{" "}
            {card.subtasks!.total - card.subtasks!.done === 1
              ? "subtask"
              : "subtasks"}
            . Complete them first, or open the task and confirm there.
          </div>
        )}
        <ul role="none">
          {columns.map((column) => {
            const current = column.id === columnId;
            const blocked =
              !current && column.category === "DONE" && hasOpenSubtasks(card);
            const off = current || !card.movable || blocked;
            return (
              <li role="none" key={column.id}>
                <button
                  type="button"
                  role="menuitem"
                  tabIndex={-1}
                  className={current ? "cur" : off ? "dis" : undefined}
                  aria-disabled={off ? true : undefined}
                  onClick={() => {
                    if (!off) onMove(column.id);
                  }}
                >
                  {column.name}
                  {blocked && <small>unavailable</small>}
                  {current && (
                    <>
                      <Tick />
                      <small>Current</small>
                    </>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
        {!card.movable && <p className="nopermit">{WATCH_ONLY}</p>}
        <div className="sep" role="none" />
        <Link
          role="menuitem"
          tabIndex={-1}
          className="kmenu-open"
          href={`/tasks/${card.key}`}
        >
          Open task
        </Link>
      </div>
    </>
  );
}
