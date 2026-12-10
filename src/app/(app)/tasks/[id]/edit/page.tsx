import type { Metadata } from "next";
import { notFound } from "next/navigation";
import type { Viewer } from "@/server/auth/viewer";
import { getTaskEdit } from "@/server/work/tasks";
import { AreaPage } from "../../../_components/area-page";
import { Denied } from "../../../_components/states";
import { TaskLoading } from "../loading-task";
import { EditForm } from "./edit-form";

export const metadata: Metadata = {
  title: "Edit task - Open Task",
};

type Params = Promise<{ id: string }>;

export default function EditTaskPage({ params }: { params: Params }) {
  return (
    <AreaPage area="tasks" fallback={<TaskLoading />}>
      {(viewer) => <EditTask viewer={viewer} params={params} />}
    </AreaPage>
  );
}

async function EditTask({
  viewer: { actor },
  params,
}: {
  viewer: Viewer;
  params: Params;
}) {
  const form = await getTaskEdit(actor, (await params).id);
  if (!form) notFound();
  if (form.status === "denied") return <Denied />;
  return (
    <EditForm
      key={form.key}
      viewer={{ id: actor.membershipId, name: actor.name ?? actor.email }}
      task={form}
    />
  );
}
