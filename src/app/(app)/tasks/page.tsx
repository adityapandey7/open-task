import type { Metadata } from "next";
import Link from "next/link";
import type { Viewer } from "@/server/auth/viewer";
import { getSplit } from "@/server/work/split";
import { listTasks, mayCreateTask } from "@/server/work/tasks";
import { AreaPage } from "../_components/area-page";
import { Denied } from "../_components/states";
import { CreatedBanner } from "./created-banner";
import { TasksLoading } from "./loading-tasks";
import { TaskList } from "./task-list";

export const metadata: Metadata = {
  title: "Tasks - Open Task",
};

type Search = Promise<{
  page?: string | string[];
  order?: string | string[];
  split?: string | string[];
}>;

export default function TasksPage({ searchParams }: { searchParams: Search }) {
  return (
    <AreaPage area="tasks" fallback={<TasksLoading />}>
      {(viewer) => <Tasks viewer={viewer} searchParams={searchParams} />}
    </AreaPage>
  );
}

const SUBTITLES = {
  ADMIN: "All tasks in the workspace.",
  MANAGER: "Tasks for your assigned clients.",
  MEMBER: "Tasks assigned to you.",
  GUEST: "Tasks assigned to you.",
} as const;

/** What an empty list says. */
function emptyText(role: keyof typeof SUBTITLES, canCreate: boolean) {
  switch (role) {
    case "ADMIN":
      return ["No tasks yet", "Create the first task and give it an owner."];
    case "MANAGER":
      // A Manager who cannot create is one with no client.
      return canCreate
        ? ["No tasks yet", "Tasks for your assigned clients appear here."]
        : [
            "No tasks to show",
            "A workspace Admin needs to assign you to a client.",
          ];
    case "MEMBER":
      return [
        "No tasks assigned to you",
        "Create one for yourself, or wait to be assigned.",
      ];
    case "GUEST":
      return [
        "No tasks assigned to you",
        "Tasks appear here when your team assigns them to you.",
      ];
  }
}

async function Tasks({
  viewer: { actor },
  searchParams,
}: {
  viewer: Viewer;
  searchParams: Search;
}) {
  const query = await searchParams;
  const [list, canCreate, split] = await Promise.all([
    listTasks(actor, query),
    mayCreateTask(actor),
    getSplit(actor, query.split),
  ]);
  // A client user never gets here: the shell sends them to their portal.
  if (!list || actor.role === "CLIENT") return <Denied />;
  const [title, text] = emptyText(actor.role, canCreate);

  return (
    <>
      {split && <CreatedBanner tasks={split} />}
      <TaskList
      viewerId={actor.membershipId}
      initial={list}
      subtitle={SUBTITLES[actor.role]}
      canCreate={canCreate}
      empty={
        <>
          <div className="phead">
            <div>
              <h1>Tasks</h1>
            </div>
          </div>
          <div className="empty wide">
            <h2>{title}</h2>
            <p>{text}</p>
            {canCreate && (
              <Link className="btn btn-primary" href="/tasks/new">
                New task
              </Link>
            )}
          </div>
        </>
      }
      />
    </>
  );
}
