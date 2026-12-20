"use client";

// The task list (S17 mockup). Another page or order is fetched while the rows
// already shown stay, and the address follows, so Back and reload keep it.
import Link from "next/link";
import { unstable_rethrow, useSearchParams } from "next/navigation";
import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { pageSummary } from "@/lib/task-list";
import {
  parseTaskQuery,
  serialiseTaskQuery,
  taskQueryHref,
  type TaskQuery,
} from "@/lib/task-query";
import type { TaskList as List } from "@/server/work/tasks";
import { EXPORT_NOTICES_ID, ExportControl } from "../_components/export-control";
import { loadTasks } from "./actions";
import { TaskTable } from "./task-table";

const hrefOf = (query: TaskQuery) => taskQueryHref("/tasks", query);

/** Which tasks, whatever page and order they are listed in. */
const filtersOf = (query: TaskQuery) =>
  serialiseTaskQuery({ ...query, page: 1, order: "soonest" });

export function TaskList({
  viewerId,
  initial,
  query,
  subtitle,
  canCreate,
  canExport,
  bar,
  empty,
}: {
  viewerId: string;
  /** As the server rendered it. A newer one replaces whatever was paged to. */
  initial: List;
  /** What the address asked for when the server rendered `initial`. */
  query: TaskQuery;
  subtitle: string;
  canCreate: boolean;
  /** An Admin or a Manager: the Export control is shown (E09 S78). */
  canExport: boolean;
  /** The filter bar, drawn by the page. */
  bar: ReactNode;
  empty: ReactNode;
}) {
  const [fetched, setFetched] = useState<{
    from: List;
    list: List;
    query: TaskQuery;
  } | null>(null);
  const list = fetched?.from === initial ? fetched.list : initial;
  const shown = fetched?.from === initial ? fetched.query : query;
  const [loading, setLoading] = useState<TaskQuery | null>(null);
  const [failed, setFailed] = useState<TaskQuery | null>(null);
  // Only the newest request may change anything.
  const latest = useRef(0);

  async function load(next: TaskQuery) {
    const turn = ++latest.current;
    setLoading(next);
    setFailed(null);
    try {
      const result = await loadTasks(viewerId, serialiseTaskQuery(next));
      if (turn !== latest.current) return;
      if (result.status === "stale") return window.location.reload();
      if (result.status === "failed") setFailed(next);
      else {
        setFetched({ from: initial, list: result.list, query: next });
        const href = hrefOf(next);
        const here = window.location.pathname + window.location.search;
        if (here !== href) window.history.pushState(null, "", href);
      }
    } catch (error) {
      unstable_rethrow(error); // The redirect to sign in.
      if (turn !== latest.current) return;
      setFailed(next);
    }
    setLoading(null);
  }

  // Back and Forward change the address without asking for rows. A change of
  // filters is the page's own navigation: the server sends the new list.
  const address = hrefOf(
    parseTaskQuery(new URLSearchParams(useSearchParams().toString())),
  );
  const follow = useEffectEvent((href: string) => {
    if (href === hrefOf(shown)) return;
    const wanted = parseTaskQuery(new URLSearchParams(href.split("?")[1]));
    if (filtersOf(wanted) === filtersOf(shown)) void load(wanted);
  });
  useEffect(() => {
    // After this render is done with, not in the middle of it.
    const next = setTimeout(() => follow(address));
    return () => clearTimeout(next);
  }, [address]);

  // Once the page is left, an answer still on its way is ignored.
  useEffect(
    () => () => {
      latest.current++;
      setLoading(null);
      setFailed(null);
    },
    [],
  );

  if (list.total === 0) return empty;

  const { order } = shown;
  const busy = loading !== null;
  const arrow = order === "soonest" ? "↑" : "↓";
  const flip = () => {
    if (!busy) {
      void load({
        ...shown,
        page: 1,
        order: order === "soonest" ? "latest" : "soonest",
      });
    }
  };
  const turner = (label: string, page: number) => {
    const possible = !busy && page >= 1 && page <= list.pages;
    return (
      <button
        className="btn btn-secondary btn-small"
        type="button"
        aria-disabled={!possible}
        onClick={() => {
          if (possible) void load({ ...shown, page });
        }}
      >
        {label}
      </button>
    );
  };

  return (
    <>
      <div className="phead">
        <div>
          <h1>Tasks</h1>
          <p>{subtitle}</p>
        </div>
        {(canExport || canCreate) && (
          <div className="exp-actions">
            {canExport && (
              <ExportControl
                query={serialiseTaskQuery({ ...shown, page: 1 })}
                total={list.total}
              />
            )}
            {canCreate && (
              <Link className="btn btn-primary" href="/tasks/new">
                New task
              </Link>
            )}
          </div>
        )}
      </div>
      <div id={EXPORT_NOTICES_ID} />
      {bar}
      {failed && (
        <div className="listfail">
          <div className="alert alert-danger" role="alert">
            <strong>We could not load that page.</strong> You are still on page{" "}
            {list.page}.
          </div>
          <div className="actions">
            <button
              className="btn btn-secondary"
              type="button"
              onClick={() => void load(failed)}
            >
              Try again
            </button>
          </div>
        </div>
      )}
      <div className="mobilesort">
        <button className="btn btn-secondary" type="button" onClick={flip}>
          Due date: {order} first {arrow}
        </button>
      </div>
      <div className={busy ? "taskwrap busy" : "taskwrap"} aria-busy={busy}>
        <TaskTable
          list={list}
          order={order}
          dueSort={
            <button className="sortbtn" type="button" onClick={flip}>
              Due date {arrow}
            </button>
          }
        />
      </div>
      <nav className="pager" aria-label="Pages">
        <span role="status">
          {loading ? `Loading page ${loading.page}...` : pageSummary(list)}
        </span>
        <div>
          {turner("Previous", list.page - 1)}
          {turner("Next", list.page + 1)}
        </div>
      </nav>
    </>
  );
}
