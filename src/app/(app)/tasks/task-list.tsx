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
import { PRIORITY_LABELS } from "@/lib/task";
import {
  listHref,
  pageSummary,
  parseListQuery,
  type ListQuery,
} from "@/lib/task-list";
import type { TaskList as List } from "@/server/work/tasks";
import { loadTasks } from "./actions";
import { StatusPill } from "./pill";

// A repeated name is unusable, as it is to the server, which gets an array.
const only = (search: URLSearchParams, name: string) => {
  const values = search.getAll(name);
  return values.length === 1 ? values[0] : undefined;
};

const queryOf = (search: URLSearchParams) =>
  parseListQuery({
    page: only(search, "page"),
    order: only(search, "order"),
  });

export function TaskList({
  viewerId,
  initial,
  subtitle,
  canCreate,
  empty,
}: {
  viewerId: string;
  /** As the server rendered it. A newer one replaces whatever was paged to. */
  initial: List;
  subtitle: string;
  canCreate: boolean;
  empty: ReactNode;
}) {
  const [fetched, setFetched] = useState<{ from: List; list: List } | null>(
    null,
  );
  const list = fetched?.from === initial ? fetched.list : initial;
  const [loading, setLoading] = useState<ListQuery | null>(null);
  const [failed, setFailed] = useState<ListQuery | null>(null);
  // Only the newest request may change anything.
  const latest = useRef(0);

  async function load(query: ListQuery) {
    const turn = ++latest.current;
    setLoading(query);
    setFailed(null);
    try {
      const result = await loadTasks(viewerId, query);
      if (turn !== latest.current) return;
      if (result.status === "stale") return window.location.reload();
      if (result.status === "failed") setFailed(query);
      else {
        setFetched({ from: initial, list: result.list });
        const href = listHref(query);
        const here = window.location.pathname + window.location.search;
        if (here !== href) window.history.pushState(null, "", href);
      }
    } catch (error) {
      unstable_rethrow(error); // The redirect to sign in.
      if (turn !== latest.current) return;
      setFailed(query);
    }
    setLoading(null);
  }

  // Back and Forward change the address without asking for rows.
  const address = listHref(queryOf(useSearchParams()));
  const follow = useEffectEvent((href: string) => {
    if (href !== listHref(list.asked)) {
      void load(queryOf(new URLSearchParams(href.split("?")[1])));
    }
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

  const { order } = list.asked;
  const busy = loading !== null;
  const arrow = order === "soonest" ? "↑" : "↓";
  const flip = () => {
    if (!busy) {
      void load({ page: 1, order: order === "soonest" ? "latest" : "soonest" });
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
          if (possible) void load({ page, order });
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
        {canCreate && (
          <Link className="btn btn-primary" href="/tasks/new">
            New task
          </Link>
        )}
      </div>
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
        <table className="tasks">
          <thead>
            <tr>
              <th scope="col" className="c-id">
                ID
              </th>
              <th scope="col">Title</th>
              <th scope="col" className="c-client">
                Client
              </th>
              <th scope="col" className="c-owner">
                Owner
              </th>
              <th scope="col" className="c-status">
                Status
              </th>
              <th scope="col" className="c-pri">
                Priority
              </th>
              <th
                scope="col"
                className="c-due"
                aria-sort={order === "soonest" ? "ascending" : "descending"}
              >
                <button className="sortbtn" type="button" onClick={flip}>
                  Due date {arrow}
                </button>
              </th>
            </tr>
          </thead>
          <tbody>
            {list.rows.map((task) => (
              <tr key={task.key}>
                <td className="tid">{task.key}</td>
                <td className="title">
                  <Link href={`/tasks/${task.key}`}>{task.title}</Link>
                  {task.watching && (
                    <>
                      {" "}
                      <span className="badge plain watching">Watching</span>
                    </>
                  )}
                </td>
                <td data-l="Client">
                  <div>
                    {task.client ?? "No client"}
                    {task.project && (
                      <span className="sub">{task.project}</span>
                    )}
                  </div>
                </td>
                <td data-l="Owner">{task.owner}</td>
                <td data-l="Status">
                  <div>
                    <StatusPill status={task.status} />
                  </div>
                </td>
                <td data-l="Priority">
                  <span
                    className={task.priority === "URGENT" ? "urgent" : undefined}
                  >
                    {PRIORITY_LABELS[task.priority]}
                  </span>
                </td>
                <td data-l="Due">{task.due ?? "No date"}</td>
              </tr>
            ))}
          </tbody>
        </table>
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
