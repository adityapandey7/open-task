// The List / Kanban / Calendar switcher (S55 mockup): a group of links, so each
// view has its own address (`view=`) and every filter carries over. Calendar
// came with S56.
import Link from "next/link";
import { VIEW_LABELS, viewQuery } from "@/lib/kanban";
import {
  taskQueryHref,
  VIEWS,
  type TaskQuery,
  type View,
} from "@/lib/task-query";

const ICONS: Record<View, React.ReactNode> = {
  list: <path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />,
  kanban: <path d="M4 4h4v16H4zM10 4h4v10h-4zM16 4h4v13h-4z" />,
  calendar: (
    <>
      <rect x="3" y="5" width="18" height="16" rx="2" />
      <path d="M3 10h18M8 3v4M16 3v4" />
    </>
  ),
};

const Icon = ({ view }: { view: View }) => (
  <svg
    width="18"
    height="18"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    {ICONS[view]}
  </svg>
);

/** The view the page draws for a query. */
export const shownView = (query: TaskQuery): View => query.view;

export function ViewSwitch({
  path,
  query,
}: {
  /** "/tasks" or "/dashboard". */
  path: string;
  query: TaskQuery;
}) {
  const current = shownView(query);
  return (
    <nav className="vsw" aria-label="View">
      {VIEWS.map((view) => (
        <Link
          key={view}
          href={taskQueryHref(path, viewQuery(query, view))}
          aria-current={view === current ? "page" : undefined}
        >
          <Icon view={view} />
          {VIEW_LABELS[view]}
        </Link>
      ))}
    </nav>
  );
}
