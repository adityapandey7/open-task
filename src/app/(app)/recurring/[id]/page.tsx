// One rule (E08 S66 mockups 9, 12, 15): what it makes, the next 5 dates, and what
// it has done. Admin and the client's Manager may edit or stop it; others read.
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { Viewer } from "@/server/auth/viewer";
import { getRulePage, type RulePageView } from "@/server/work/rule-pages";
import { WORKSPACE_TZ } from "@/lib/work-day";
import { AreaPage } from "../../_components/area-page";
import { InfoIcon, WarnIcon } from "../../_components/state-icons";
import { NextDates } from "../next-dates";
import { RuleButtons } from "../rule-buttons";
import { RuleToast } from "../rule-toast";
import { RulesLoading } from "../rules-states";

export const metadata: Metadata = {
  title: "Recurring rule - Open Task",
};

type Params = Promise<{ id: string }>;
type Search = Promise<Record<string, string | string[] | undefined>>;

export default function RulePage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Search;
}) {
  return (
    <AreaPage area="recurring" fallback={<RulesLoading />}>
      {(viewer) => <Rule viewer={viewer} params={params} searchParams={searchParams} />}
    </AreaPage>
  );
}

const TOASTS = {
  created: "Rule saved. Tasks are created from its start date.",
  edited: "Changes saved. They apply to future tasks only.",
} as const;

async function Rule({
  viewer: { actor },
  params,
  searchParams,
}: {
  viewer: Viewer;
  params: Params;
  searchParams: Search;
}) {
  const [{ id }, raw] = await Promise.all([params, searchParams]);
  const view = await getRulePage(actor, id, new Date());
  if (!view) notFound();
  const saved = Array.isArray(raw.saved) ? raw.saved[0] : raw.saved;
  const toast =
    saved === "stopped" && view.stopped
      ? `Rule stopped. ${view.taskCount} ${view.taskCount === 1 ? "task" : "tasks"} kept.`
      : saved === "created" || saved === "edited"
        ? TOASTS[saved]
        : null;
  return <Body view={view} screen={actor.membershipId} toast={toast} />;
}

function Body({
  view,
  screen,
  toast,
}: {
  view: RulePageView;
  screen: string;
  toast: string | null;
}) {
  const stopped = view.stopped !== null;
  return (
    <div className="rc">
      {toast && <RuleToast text={toast} />}
      <nav className="rc-crumbs" aria-label="Breadcrumb">
        <Link href="/recurring">Recurring</Link>
        <span aria-hidden="true"> / </span>
        <span>{view.number}</span>
      </nav>
      <div className="phead">
        <div>
          <h1>{view.title}</h1>
          <p>
            <span className={stopped ? "rc-badge stopped" : "rc-badge"}>
              {stopped ? "Stopped" : "Active"}
            </span>{" "}
            {view.number} &middot; {view.client.name} &middot; created by {view.createdBy} on{" "}
            {view.createdOn}
          </p>
        </div>
        <RuleButtons
          screen={screen}
          ruleId={view.id}
          title={view.title}
          canManage={view.canManage}
          stopped={stopped}
          taskCount={view.taskCount}
          from={view.nextTask}
        />
      </div>

      {stopped && view.stopped && (
        <div className="rc-alert info">
          <InfoIcon />
          <div>
            <p>
              <strong>This rule was stopped.</strong> Stopped on {view.stopped.on} by{" "}
              {view.stopped.by}. It made {view.taskCount}{" "}
              {view.taskCount === 1 ? "task" : "tasks"} and they stay in the Tasks list
              {view.taskCount > 0 && (
                <>
                  : <Link href={view.tasksHref}>show them</Link>
                </>
              )}
              . A stopped rule can&apos;t be restarted.
            </p>
          </div>
        </div>
      )}
      {!view.canManage && !stopped && (
        <div className="rc-alert info" id="rc-why">
          <InfoIcon />
          <div>
            <p>
              <strong>You can see this rule but not change it.</strong> Only an Admin or the
              client&apos;s Manager can edit or stop it.
              {view.ask && ` Ask ${view.ask}.`}
            </p>
          </div>
        </div>
      )}
      {view.ownerWarning && (
        <div className="rc-alert warn">
          <WarnIcon />
          <div>
            <p>
              <strong>{view.ownerWarning.name} is deactivated.</strong>{" "}
              {view.ownerWarning.skippedDay
                ? `No task was created on ${view.ownerWarning.skippedDay}. We try again every day until you choose a new owner.`
                : "The next task can't be created until you choose a new owner."}
            </p>
            {view.canManage && (
              <Link className="btn btn-secondary btn-small" href={`/recurring/${view.id}/edit`}>
                Choose a new owner
              </Link>
            )}
          </div>
        </div>
      )}

      <div className="rc-cols">
        <div className="rc-main">
          <section className="rc-card" aria-labelledby="rc-sum-h">
            <h2 id="rc-sum-h">Summary</h2>
            <dl className="rc-dl">
              <div>
                <dt>Repeats</dt>
                <dd>{view.schedule}</dd>
              </div>
              <div>
                <dt>Client</dt>
                <dd>{view.client.name}</dd>
              </div>
              <div>
                <dt>Owner</dt>
                <dd>
                  {view.owner.name}
                  {view.owner.deactivated && (
                    <> <span className="rc-badge warn">Deactivated</span></>
                  )}
                </dd>
              </div>
              <div>
                <dt>Priority</dt>
                <dd>{view.priority}</dd>
              </div>
              <div>
                <dt>Due</dt>
                <dd>{view.due}</dd>
              </div>
              <div>
                <dt>Starts</dt>
                <dd>{view.starts}</dd>
              </div>
              <div>
                <dt>Ends</dt>
                <dd>{view.ends}</dd>
              </div>
              <div>
                <dt>Time zone</dt>
                <dd>{WORKSPACE_TZ}, weeks start on Monday</dd>
              </div>
              {view.ran && (
                <div>
                  <dt>Ran</dt>
                  <dd>{view.ran}</dd>
                </div>
              )}
              {view.checklist.length > 0 && (
                <div>
                  <dt>Checklist</dt>
                  <dd>
                    <ul className="rc-plainlist">
                      {view.checklist.map((text, index) => (
                        <li key={index}>{text}</li>
                      ))}
                    </ul>
                  </dd>
                </div>
              )}
            </dl>
            <p>
              <Link className="rc-link" href={view.tasksHref}>
                Show these tasks
              </Link>{" "}
              <span className="rc-hint">
                ({view.taskCount} {view.taskCount === 1 ? "task" : "tasks"} created)
              </span>
            </p>
          </section>

          <section className="rc-card" aria-labelledby="rc-hist-h">
            <h2 id="rc-hist-h">History</h2>
            {view.history.length === 0 ? (
              <p className="rc-hint">
                {stopped
                  ? "The rule never ran."
                  : "Nothing yet. The first task is created on the start date."}
              </p>
            ) : (
              <ol className="rc-hist">
                {view.history.map((entry) => (
                  <li key={entry.id} className={`rc-h ${entry.tone}`}>
                    <span className="d">{entry.when}</span>
                    <span className="m">
                      <span className="sr">{entry.label}: </span>
                      {entry.line.map((part, index) =>
                        typeof part === "string" ? (
                          <span key={index}>{part}</span>
                        ) : view.linkTasks ? (
                          <Link key={index} href={`/tasks/${part.task}`}>
                            {part.task}
                          </Link>
                        ) : (
                          <strong key={index}>{part.task}</strong>
                        ),
                      )}
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </section>
        </div>

        {!stopped && (
          <div className="rc-side">
            <NextDates
              summary={`${view.schedule}.`}
              rows={view.preview}
              foot={view.nextTask ? `${view.nextTask} is the next task.` : null}
            />
          </div>
        )}
      </div>
    </div>
  );
}
