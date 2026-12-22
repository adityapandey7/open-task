import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { localFullDay } from "@/lib/dates";
import type { Viewer } from "@/server/auth/viewer";
import { getProject } from "@/server/work/projects";
import { AreaPage } from "../../_components/area-page";

// Not the project's name: the tab must say nothing before access is checked.
export const metadata: Metadata = {
  title: "Project - Open Task",
};

type Params = Promise<{ id: string }>;

export default function ProjectPage({ params }: { params: Params }) {
  return (
    <AreaPage area="projects">
      {(viewer) => <Project viewer={viewer} params={params} />}
    </AreaPage>
  );
}

async function Project({
  viewer: { actor },
  params,
}: {
  viewer: Viewer;
  params: Params;
}) {
  const { id } = await params;
  const project = await getProject(actor, id);
  if (!project) notFound();
  const client = project.canOpenClient ? (
    <Link href={`/clients/${project.client.id}`}>{project.client.name}</Link>
  ) : (
    project.client.name
  );

  return (
    <>
      <p className="crumb">
        <Link href="/clients">Clients</Link> / {client}
      </p>
      <div className="phead">
        <div>
          <h1>{project.name}</h1>
        </div>
      </div>
      <dl className="facts">
        <div>
          <dt>Client</dt>
          <dd>{client}</dd>
        </div>
        <div>
          <dt>Added</dt>
          <dd>{localFullDay(project.createdAt)}</dd>
        </div>
      </dl>
    </>
  );
}
