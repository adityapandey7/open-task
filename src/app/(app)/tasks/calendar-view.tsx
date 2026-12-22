"use client";

// The Calendar view (S56 mockup): a Monday-first month grid with each task on
// its due date as a chip coloured by status (overdue red), at most three a day
// then "+N more", which opens the whole day in a popover. Phones get a compact
// month with a dot per task and the chosen day's tasks as cards below. The
// month changes by the arrows, Today, or Page Up / Page Down in the grid; the
// heading switches at once and the grid shows placeholders until the month
// arrives. Chips only link to their task: nothing is dragged between days.
import Link from "next/link";
import { unstable_rethrow, useRouter } from "next/navigation";
import {
  useEffect,
  useId,
  useRef,
  useState,
  useTransition,
  type KeyboardEvent,
} from "react";
import {
  chipName,
  chipTone,
  DAY_CHIPS,
  dayHeading,
  dayHeadingYear,
  dayListQuery,
  dayName,
  emptyMonthText,
  LEGEND,
  monthGrid,
  monthHref,
  monthLabel,
  monthSummary,
  moveDay,
  noDueText,
  PHONE_CARDS,
  sameDayIn,
  shortMonth,
  stepMonth,
  tasksDue,
  todayNote,
  WEEKDAY_NAMES,
  type GridDay,
} from "@/lib/calendar";
import { viewQuery } from "@/lib/kanban";
import {
  hasFilters,
  serialiseTaskQuery,
  taskQueryHref,
  type TaskQuery,
} from "@/lib/task-query";
import type {
  CalendarDay,
  CalendarTask,
  DayList,
} from "@/server/work/calendar";
import { CalendarSkeleton } from "../_components/calendar-skeleton";
import { loadCalendarDay } from "./actions";

/** What the server read for the month; null when it could not be read. */
export interface CalendarData {
  days: CalendarDay[];
  inMonth: number;
  noDue: number;
  selected: DayList;
}

type DayState =
  | { state: "loading" }
  | { state: "failed" }
  | { state: "ok"; total: number; tasks: CalendarTask[] };

// The day to focus once the month a key asked for has loaded (Page Up/Down).
let refocus: { month: string; iso: string } | null = null;

const Chevron = ({ back }: { back?: boolean }) => (
  <svg
    width="20"
    height="20"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d={back ? "m15 18-6-6 6-6" : "m9 18 6-6-6-6"} />
  </svg>
);

export function CalendarView({
  viewerId,
  path,
  query,
  month,
  today,
  current,
  data,
  level = 2,
  clearHref,
}: {
  viewerId: string;
  /** "/tasks" or "/dashboard". */
  path: string;
  /** The Calendar's own query, filters and month: its links keep them. */
  query: TaskQuery;
  /** The month shown, YYYY-MM. */
  month: string;
  /** The workspace's today, YYYY-MM-DD. */
  today: string;
  /** The workspace's current month, YYYY-MM. */
  current: string;
  data: CalendarData | null;
  /** The heading level of the month's name. */
  level?: 2 | 3;
  /** Where "Clear all" of an empty month goes. */
  clearHref: string;
}) {
  const router = useRouter();
  const headingId = useId();
  const [pending, startTransition] = useTransition();
  const [asked, setAsked] = useState<string | null>(null);
  // The month asked for, until it has arrived.
  const loading = pending && asked !== null && asked !== month ? asked : null;
  const shown = loading ?? month;
  const Heading = level === 2 ? "h2" : "h3";
  const prev = stepMonth(shown, -1);
  const next = stepMonth(shown, 1);
  const search = serialiseTaskQuery(query);

  function go(to: string | null, focusDay?: string) {
    if (to === null) return;
    setAsked(to);
    refocus = focusDay ? { month: to, iso: focusDay } : null;
    startTransition(() => router.push(monthHref(path, query, to, current)));
  }

  const filtered = hasFilters(query);
  const empty =
    !loading && data?.inMonth === 0 ? emptyMonthText(month, filtered) : null;

  return (
    <div className="calview" data-month={shown}>
      {empty && (
        <div className="calempty">
          <p className="calempty-title">{empty.title}</p>
          {empty.hint && <p>{empty.hint}</p>}
          {filtered && (
            <Link className="btn btn-secondary" href={clearHref}>
              Clear all
            </Link>
          )}
        </div>
      )}
      <div className="calhead">
        <span className="navb">
          <button
            type="button"
            className="iconbtn"
            aria-label={prev ? `Previous month, ${monthLabel(prev)}` : "Previous month"}
            disabled={prev === null}
            onClick={() => go(prev)}
          >
            <Chevron back />
          </button>
          <button
            type="button"
            className="iconbtn"
            aria-label={next ? `Next month, ${monthLabel(next)}` : "Next month"}
            disabled={next === null}
            onClick={() => go(next)}
          >
            <Chevron />
          </button>
        </span>
        <Heading id={headingId} className="calmonth">
          {monthLabel(shown)}
        </Heading>
        {loading && <span className="tg-spin" aria-hidden="true" />}
        <button
          type="button"
          className="btn btn-secondary caltoday"
          disabled={shown === current}
          onClick={() => go(current)}
        >
          Today
        </button>
        <span className="sp" />
        <p className="tz">{todayNote(today)}</p>
      </div>
      {loading ? (
        <>
          <p className="calsum" aria-live="polite">
            Loading tasks for {monthLabel(loading)}
          </p>
          <CalendarSkeleton month={loading} />
        </>
      ) : data === null ? (
        <div className="glist-fail calfail">
          <div className="alert alert-danger" role="alert">
            <strong>Could not load tasks.</strong> We could not load{" "}
            {monthLabel(month)}. Your filters are unchanged.
          </div>
          <div className="actions">
            <button
              className="btn btn-secondary"
              type="button"
              onClick={() => startTransition(() => router.refresh())}
            >
              Try again
            </button>
            <Link
              className="btn btn-secondary"
              href={taskQueryHref(path, viewQuery(query, "list"))}
            >
              Switch to List
            </Link>
          </div>
        </div>
      ) : (
        <MonthBody
          key={`${month}?${search}`}
          viewerId={viewerId}
          path={path}
          query={query}
          search={search}
          month={month}
          today={today}
          data={data}
          headingId={headingId}
          level={level}
          onMonth={go}
        />
      )}
    </div>
  );
}

function MonthBody({
  viewerId,
  path,
  query,
  search,
  month,
  today,
  data,
  headingId,
  level,
  onMonth,
}: {
  viewerId: string;
  path: string;
  query: TaskQuery;
  search: string;
  month: string;
  today: string;
  data: CalendarData;
  headingId: string;
  level: 2 | 3;
  onMonth: (to: string, focusDay?: string) => void;
}) {
  const grid = monthGrid(month);
  const days = new Map(data.days.map((day) => [day.iso, day]));
  const inGrid = new Set(grid.weeks.flat().map((day) => day.iso));
  const filtered = hasFilters(query);
  const [lists, setLists] = useState<Record<string, DayState>>(() => ({
    [data.selected.iso]: {
      state: "ok",
      total: data.selected.total,
      tasks: data.selected.tasks,
    },
  }));
  const [focus, setFocus] = useState(() =>
    refocus?.month === month && inGrid.has(refocus.iso)
      ? refocus.iso
      : data.selected.iso,
  );
  const [open, setOpen] = useState<{ iso: string; from: "more" | "cell" } | null>(
    null,
  );
  const [selected, setSelected] = useState(data.selected.iso);
  const [expanded, setExpanded] = useState(false);
  const desk = useRef<HTMLDivElement>(null);
  const Sub = level === 2 ? "h3" : "h4";

  // A month opened by Page Up / Page Down keeps the keyboard in the grid.
  useEffect(() => {
    if (refocus?.month !== month) return;
    refocus = null;
    desk.current
      ?.querySelector<HTMLElement>(`[data-day="${focus}"]`)
      ?.focus({ preventScroll: true });
    // Once, for the month this body was made for.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const totalOf = (iso: string) => days.get(iso)?.total ?? 0;

  async function load(iso: string, force = false) {
    const now = lists[iso];
    if (!force && (now?.state === "ok" || now?.state === "loading")) return;
    setLists((was) => ({ ...was, [iso]: { state: "loading" } }));
    let found: DayState = { state: "failed" };
    try {
      const result = await loadCalendarDay(viewerId, search, iso);
      if (result.status === "stale") return window.location.reload();
      if (result.status === "ok") {
        found = { state: "ok", total: result.total, tasks: result.tasks };
      }
    } catch (error) {
      unstable_rethrow(error); // The redirect to sign in.
    }
    setLists((was) => ({ ...was, [iso]: found }));
  }

  function openDay(iso: string, from: "more" | "cell") {
    setOpen({ iso, from });
    void load(iso);
  }

  function closeDay(refocusOpener: boolean) {
    const was = open;
    setOpen(null);
    if (!refocusOpener || !was) return;
    const cell = desk.current?.querySelector<HTMLElement>(`[data-day="${was.iso}"]`);
    const target =
      was.from === "more"
        ? cell?.querySelector<HTMLElement>(".more-btn")
        : cell;
    target?.focus();
  }

  function moveTo(iso: string) {
    setFocus(iso);
    desk.current?.querySelector<HTMLElement>(`[data-day="${iso}"]`)?.focus();
  }

  function cellKeys(event: KeyboardEvent<HTMLDivElement>, day: GridDay) {
    // Keys inside a chip, "+N more" or the popover are theirs.
    if (event.target !== event.currentTarget) return;
    if (event.key === "PageUp" || event.key === "PageDown") {
      event.preventDefault();
      const to = stepMonth(month, event.key === "PageUp" ? -1 : 1);
      if (to) onMonth(to, sameDayIn(day.iso, to));
      return;
    }
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      if (totalOf(day.iso) > 0) openDay(day.iso, "cell");
      return;
    }
    const to = moveDay(day.iso, event.key);
    if (to === null) return;
    event.preventDefault();
    if (inGrid.has(to)) moveTo(to);
  }

  function choose(iso: string) {
    setSelected(iso);
    setExpanded(false);
    if (totalOf(iso) > 0) void load(iso);
  }

  const listHref = (iso: string) =>
    taskQueryHref(path, dayListQuery(query, iso));

  return (
    <div className="calbody">
      <p className="calsum">{monthSummary(data.inMonth, month)}</p>

      <div
        className="cal"
        role="grid"
        aria-labelledby={headingId}
        ref={desk}
        data-testid="calendar-grid"
      >
        <div className="calw" role="row">
          {WEEKDAY_NAMES.map((name) => (
            <div role="columnheader" key={name} aria-label={name}>
              {name.slice(0, 3)}
            </div>
          ))}
        </div>
        {grid.weeks.map((week, row) => (
          <div className="calg" role="row" key={week[0].iso}>
            {week.map((day) => {
              const found = days.get(day.iso);
              const total = found?.total ?? 0;
              const chips = found?.chips ?? [];
              const more = total - Math.min(chips.length, DAY_CHIPS);
              const active = focus === day.iso;
              const classes = ["day"];
              if (!day.inMonth) classes.push("out");
              if (day.weekday > 4) classes.push("we");
              if (day.iso === today) classes.push("today");
              if (row === grid.weeks.length - 1) classes.push("last-row");
              return (
                <div
                  key={day.iso}
                  role="gridcell"
                  className={classes.join(" ")}
                  data-day={day.iso}
                  tabIndex={active ? 0 : -1}
                  aria-label={dayName(day.iso, total)}
                  aria-current={day.iso === today ? "date" : undefined}
                  onFocus={(event) => {
                    if (event.target === event.currentTarget) setFocus(day.iso);
                  }}
                  onKeyDown={(event) => cellKeys(event, day)}
                >
                  <span className="dn" aria-hidden="true">
                    {day.date}
                    {(day.date === 1 || day.iso === grid.weeks[0][0].iso) && (
                      <small className="mlabel">{shortMonth(day.iso)}</small>
                    )}
                  </span>
                  {chips.slice(0, DAY_CHIPS).map((task) => (
                    <Link
                      key={task.key}
                      href={`/tasks/${task.key}`}
                      prefetch={false}
                      className={`dchip ${chipTone(task.status.category, task.overdue)}`}
                      data-key={task.key}
                      title={task.title}
                      aria-label={chipName(task)}
                      tabIndex={active ? 0 : -1}
                    >
                      <span className="id">{task.key.slice(2)}</span>
                      <span className="tt">{task.title}</span>
                    </Link>
                  ))}
                  {more > 0 && (
                    <button
                      type="button"
                      className="more-btn"
                      tabIndex={active ? 0 : -1}
                      aria-haspopup="dialog"
                      aria-expanded={open?.iso === day.iso}
                      aria-label={`${more} more tasks due ${longLabel(day.iso)}`}
                      onClick={() => {
                        setFocus(day.iso);
                        if (open?.iso === day.iso) closeDay(false);
                        else openDay(day.iso, "more");
                      }}
                    >
                      +{more} more
                    </button>
                  )}
                  {open?.iso === day.iso && (
                    <DayPopover
                      iso={day.iso}
                      total={total}
                      state={lists[day.iso] ?? { state: "loading" }}
                      right={day.weekday >= 4}
                      up={row >= grid.weeks.length - 2 && grid.weeks.length > 4}
                      listHref={listHref(day.iso)}
                      onRetry={() => void load(day.iso, true)}
                      onClose={closeDay}
                    />
                  )}
                </div>
              );
            })}
          </div>
        ))}
      </div>

      <div className="mcal">
        <table className="mgrid" aria-label={`${monthLabel(month)}, by day`}>
          <thead>
            <tr>
              {WEEKDAY_NAMES.map((name) => (
                <th key={name} scope="col" abbr={name}>
                  {name[0]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {grid.weeks.map((week) => (
              <tr key={week[0].iso}>
                {week.map((day) => {
                  const found = days.get(day.iso);
                  const total = found?.total ?? 0;
                  const classes = [];
                  if (!day.inMonth) classes.push("out");
                  if (day.iso === today) classes.push("today");
                  if (day.iso === selected) classes.push("selday");
                  return (
                    <td key={day.iso} className={classes.join(" ") || undefined}>
                      <button
                        type="button"
                        data-day={day.iso}
                        aria-pressed={day.iso === selected}
                        aria-label={dayName(day.iso, total)}
                        aria-current={day.iso === today ? "date" : undefined}
                        onClick={() => choose(day.iso)}
                      >
                        <span className="num">{day.date}</span>
                        <span className="dots" aria-hidden="true">
                          {Array.from({ length: Math.min(total, DAY_CHIPS) }, (_, at) => (
                            <i key={at} className={found?.chips[at]?.overdue ? "o" : undefined} />
                          ))}
                          {total > DAY_CHIPS && <b>+{total - DAY_CHIPS}</b>}
                        </span>
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
        <section className="agenda" aria-labelledby={`${headingId}-day`}>
          <Sub id={`${headingId}-day`}>
            {dayHeading(selected)}{" "}
            <span>{totalOf(selected) === 0 ? "No tasks due" : tasksDue(totalOf(selected))}</span>
          </Sub>
          <p className="sr" aria-live="polite">
            {dayName(selected, totalOf(selected))}
          </p>
          <Agenda
            total={totalOf(selected)}
            state={lists[selected] ?? { state: "loading" }}
            expanded={expanded}
            listHref={listHref(selected)}
            onExpand={setExpanded}
            onRetry={() => void load(selected, true)}
          />
        </section>
      </div>

      <ul className="legend" aria-label="Chip colours">
        {LEGEND.map(({ tone, label }) => (
          <li key={tone}>
            <i className={tone} aria-hidden="true" />
            {label}
          </li>
        ))}
      </ul>
      {/* On an empty month "every task is on the calendar" would only puzzle. */}
      {(data.noDue > 0 || data.inMonth > 0) && (
        <p className="calnote">
          {noDueText(data.noDue, filtered)}
          {data.noDue > 0 && (
            <>
              {" "}
              <Link href={taskQueryHref(path, viewQuery(query, "list"))}>
                Open the List view
              </Link>
              , where they come last.
            </>
          )}
        </p>
      )}
    </div>
  );
}

/** "Fri 11 December 2026", for a button's name. */
const longLabel = (iso: string) => dayHeadingYear(iso);

function TaskLines({ tasks }: { tasks: CalendarTask[] }) {
  return (
    <ul>
      {tasks.map((task) => (
        <li key={task.key}>
          <Link
            href={`/tasks/${task.key}`}
            prefetch={false}
            className={`dchip ${chipTone(task.status.category, task.overdue)}`}
            data-key={task.key}
            title={task.title}
            aria-label={chipName(task)}
          >
            <span className="id">{task.key.slice(2)}</span>
            <span className="tt">{task.title}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function DayPopover({
  iso,
  total,
  state,
  right,
  up,
  listHref,
  onRetry,
  onClose,
}: {
  iso: string;
  total: number;
  state: DayState;
  right: boolean;
  up: boolean;
  listHref: string;
  onRetry: () => void;
  onClose: (refocus: boolean) => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const titleId = useId();

  useEffect(() => {
    root.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    const away = (event: MouseEvent) => {
      const cell = root.current?.closest(".day");
      if (cell && !cell.contains(event.target as Node)) onClose(false);
    };
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, [onClose]);

  const classes = ["daypop"];
  if (right) classes.push("right");
  if (up) classes.push("up");
  return (
    <div
      ref={root}
      className={classes.join(" ")}
      role="dialog"
      aria-labelledby={titleId}
      tabIndex={-1}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          onClose(true);
        }
      }}
    >
      <div className="daypop-head">
        <p className="daypop-title" id={titleId}>
          {dayHeadingYear(iso)}
        </p>
        <button
          type="button"
          className="iconbtn"
          aria-label="Close"
          onClick={() => onClose(true)}
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.4"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <path d="M6 6l12 12M18 6 6 18" />
          </svg>
        </button>
      </div>
      <p className="sub">
        {tasksDue(total)}. Everything due this day, not capped.
      </p>
      {state.state === "loading" && (
        <p className="daypop-wait">
          <span className="tg-spin" aria-hidden="true" />
          Loading the tasks of this day…
        </p>
      )}
      {state.state === "failed" && (
        <div className="daypop-fail">
          <p className="alert alert-danger" role="alert">
            We could not load this day&apos;s tasks.
          </p>
          <button type="button" className="btn btn-secondary btn-small" onClick={onRetry}>
            Try again
          </button>
        </div>
      )}
      {state.state === "ok" && (
        <>
          <TaskLines tasks={state.tasks} />
          {state.tasks.length < state.total && (
            <p className="sub">
              Showing {state.tasks.length} of {state.total}.
            </p>
          )}
        </>
      )}
      <div className="foot">
        <Link href={listHref}>Open these {total} in the list</Link>
      </div>
    </div>
  );
}

function Agenda({
  total,
  state,
  expanded,
  listHref,
  onExpand,
  onRetry,
}: {
  total: number;
  state: DayState;
  expanded: boolean;
  listHref: string;
  onExpand: (expanded: boolean) => void;
  onRetry: () => void;
}) {
  if (total === 0) {
    return <p className="agenda-none">Nothing is due this day.</p>;
  }
  if (state.state === "loading") {
    return (
      <p className="daypop-wait">
        <span className="tg-spin" aria-hidden="true" />
        Loading the tasks of this day…
      </p>
    );
  }
  const inList = (
    <Link className="agenda-list" href={listHref}>
      Open {total === 1 ? "this one" : `these ${total}`} in the list
    </Link>
  );
  if (state.state === "failed") {
    return (
      <>
        <div className="daypop-fail">
          <p className="alert alert-danger" role="alert">
            We could not load this day&apos;s tasks.
          </p>
          <button type="button" className="btn btn-secondary" onClick={onRetry}>
            Try again
          </button>
        </div>
        {inList}
      </>
    );
  }
  const shown = expanded ? state.tasks : state.tasks.slice(0, PHONE_CARDS);
  const left = state.tasks.length - PHONE_CARDS;
  return (
    <>
      <ul>
        {shown.map((task) => (
          <li key={task.key}>
            <Link
              href={`/tasks/${task.key}`}
              prefetch={false}
              className={`acard ${chipTone(task.status.category, task.overdue)}`}
              data-key={task.key}
            >
              <b>{task.title}</b>
              <span>
                {task.key} · {task.client ?? "No client"} · {task.owner} ·{" "}
                {task.status.name}
                {task.overdue && " · overdue"}
              </span>
            </Link>
          </li>
        ))}
      </ul>
      {left > 0 && (
        <button
          type="button"
          className="btn btn-secondary agenda-more"
          aria-expanded={expanded}
          onClick={() => onExpand(!expanded)}
        >
          {expanded ? "Show fewer" : `Show ${left} more`}
        </button>
      )}
      {inList}
    </>
  );
}
