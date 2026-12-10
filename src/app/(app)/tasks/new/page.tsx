import type { Metadata } from "next";
import type { Viewer } from "@/server/auth/viewer";
import { getTaskForm } from "@/server/work/tasks";
import { AreaPage } from "../../_components/area-page";
import { Denied } from "../../_components/states";
import { NewTaskHeader } from "./header";
import { NewTaskLoading } from "./loading-form";
import { TaskForm } from "./task-form";

export const metadata: Metadata = {
  title: "New task - Open Task",
};

export default function NewTaskPage() {
  return (
    <AreaPage area="tasks" fallback={<NewTaskLoading />}>
      {(viewer) => <NewTask viewer={viewer} />}
    </AreaPage>
  );
}

async function NewTask({ viewer: { actor } }: { viewer: Viewer }) {
  const form = await getTaskForm(actor);
  if (form.status === "denied") return <Denied />;
  return (
    <>
      <NewTaskHeader />
      {form.status === "no-clients" ? (
        <div className="empty">
          <h2>No clients assigned to you</h2>
          <p>
            You can create tasks once a workspace Admin assigns you to a client.
          </p>
        </div>
      ) : (
        <TaskForm
          viewer={{ id: actor.membershipId, name: actor.name ?? actor.email }}
          options={form}
        />
      )}
    </>
  );
}
