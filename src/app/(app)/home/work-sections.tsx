// My Work below Today and Upcoming (S26 mockup): Waiting on others, To review
// and Assigned by me. Each loads and fails on its own.
import Link from "next/link";
import { Suspense } from "react";
import {
  sectionsFor,
  WORK_SECTION_TITLES,
  type WorkSectionId,
} from "@/lib/work-sections";
import type { WorkActor } from "@/server/work/actor";
import {
  getWorkSection,
  type SectionRow,
  type WorkSection,
} from "@/server/work/my-work";
import { StatusPill } from "../tasks/pill";
import { CutNote } from "./cut-note";
import { SectionBoundary } from "./section-boundary";

const HINTS: Record<WorkSectionId, string> = {
  waiting: "Your tasks paused until someone else acts. Oldest due date first.",
  review:
    "Under review in clients you manage, owned by others. Approve and Request changes open the task.",
  confirm:
    "Done reported by email or WhatsApp, in clients you can confirm for. Oldest report first. Not your own reports.",
  assigned: "Tasks you gave to someone else that you can still see.",
};

const EMPTY: Record<WorkSectionId, { title: string; text: string }> = {
  waiting: {
    title: "Nothing is waiting on anyone",
    text: "Tasks of yours in a Waiting status, such as Waiting for client, show here.",
  },
  review: {
    title: "Nothing to review",
    text: "Tasks in Under review for your clients appear here.",
  },
  confirm: {
    title: "Nothing to confirm",
    text: 'Reported "Done" replies for your clients appear here.',
  },
  assigned: {
    title: "No tasks assigned by you",
    text: "Tasks you assign to a teammate appear here while you can still see them.",
  },
};

const WHAT: Record<WorkSectionId, string> = {
  waiting: "tasks waiting on others",
  review: "tasks to review",
  confirm: "tasks to confirm",
  assigned: "tasks you assigned",
};

export function WorkSections({
  actor,
  searchParams,
}: {
  actor: WorkActor;
  /** The page's filters (S52) apply to each section too. */
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ids = sectionsFor(actor.role);
  if (ids.length === 0) return null;
  return (
    <div className="mw mw-sections">
      {ids.map((id, index) => (
        <SectionBoundary
          key={id}
          id={id}
          title={WORK_SECTION_TITLES[id]}
          what={WHAT[id]}
        >
          <Suspense
            fallback={<SectionSkeleton id={id} announce={index === 0} />}
          >
            <Section actor={actor} id={id} searchParams={searchParams} />
          </Suspense>
        </SectionBoundary>
      ))}
    </div>
  );
}

/** To confirm is one card around its heading and rows (E10 S86 mockup). */
const className = (id: WorkSectionId) =>
  id === "confirm" ? "mw-sec mw-card" : "mw-sec";

function SectionSkeleton({
  id,
  announce,
}: {
  id: WorkSectionId;
  announce: boolean;
}) {
  return (
    <section
      className={className(id)}
      aria-labelledby={`h-${id}`}
      aria-busy="true"
      data-section={id}
    >
      {announce && (
        <p role="status" className="sr">
          Loading your sections
        </p>
      )}
      <header>
        <h2 id={`h-${id}`}>{WORK_SECTION_TITLES[id]}</h2>
      </header>
      <ul className="mw-list" aria-hidden="true">
        {[0, 1].map((row) => (
          <li className="mw-skel" key={row}>
            <span className="skel" style={{ width: "70%" }} />
            <span className="skel" style={{ width: "45%" }} />
          </li>
        ))}
      </ul>
    </section>
  );
}

async function Section({
  actor,
  id,
  searchParams,
}: {
  actor: WorkActor;
  id: WorkSectionId;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const section = await getWorkSection(
    actor,
    id,
    new Date(),
    undefined,
    await searchParams,
  );
  if (!section) return null;
  const { rows } = section;
  const empty = EMPTY[id];
  return (
    <section
      className={className(id)}
      aria-labelledby={`h-${id}`}
      data-section={id}
    >
      <header>
        <h2 id={`h-${id}`}>{WORK_SECTION_TITLES[id]}</h2>
        <span className={id === "confirm" && section.total > 0 ? "badge warn" : "count"}>
          {section.total}
        </span>
      </header>
      {rows.length > 0 ? (
        <>
          <p className="hint">{HINTS[id]}</p>
          <ul className="mw-list">
            {rows.map((row) => (
              <Item key={row.key} id={id} row={row} section={section} />
            ))}
          </ul>
          <CutNote shown={rows.length} total={section.total} />
        </>
      ) : (
        <div className="mw-empty">
          <h3>{empty.title}</h3>
          <p>{empty.text}</p>
        </div>
      )}
    </section>
  );
}

function Item({
  id,
  row,
  section,
}: {
  id: WorkSectionId;
  row: SectionRow;
  section: WorkSection;
}) {
  const href = `/tasks/${row.key}`;
  if (id === "confirm") {
    // Four columns: the task, who reported it when, its status, Review (S86 mockup).
    const place = [row.client, row.project].filter(Boolean).join(" / ");
    return (
      <li className="mw-item confirm">
        <div>
          <Link className="mw-title" href={href}>
            <span className="tid">{row.key}</span> {row.title}
          </Link>
          {section.showClient && place && <span className="mw-meta">{place}</span>}
        </div>
        <div>
          {row.reported && (
            <>
              <span className="sr">Reported by </span>
              {row.reported.by}
              <span className="mw-meta">{row.reported.at}</span>
            </>
          )}
        </div>
        <StatusPill status={row.status} />
        <Link
          className="btn btn-secondary btn-small"
          href={href}
          aria-label={`Review ${row.key}, opens the task`}
        >
          Review
        </Link>
      </li>
    );
  }
  const meta = [
    row.key,
    section.showClient ? row.client : null,
    section.showClient ? row.project : null,
    id === "waiting" ? null : `Owner: ${row.owner}`,
  ]
    .filter(Boolean)
    .join(" / ");
  const due = (
    <span className="mw-due">
      {row.overdue && <span className="urgent">Overdue</span>}
      {row.due ?? "No date"}
    </span>
  );
  return (
    <li className={id === "review" ? "mw-item review" : "mw-item"}>
      <div>
        <Link className="mw-title" href={href}>
          {row.title}
        </Link>
        <span className="mw-meta">{meta}</span>
      </div>
      {id === "review" ? (
        <>
          {due}
          <div className="mw-links">
            <Link
              className="btn btn-secondary btn-small"
              href={href}
              aria-label={`Approve ${row.key}, opens the task`}
            >
              Approve
            </Link>
            <Link
              className="btn btn-secondary btn-small"
              href={href}
              aria-label={`Request changes on ${row.key}, opens the task`}
            >
              Request changes
            </Link>
          </div>
        </>
      ) : (
        <>
          <StatusPill status={row.status} />
          {due}
        </>
      )}
    </li>
  );
}
