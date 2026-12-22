import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { localFullDay } from "@/lib/dates";
import { listClientUsers } from "@/server/auth/client-users";
import type { Viewer } from "@/server/auth/viewer";
import { logFailure } from "@/server/log";
import { can } from "@/server/policy/permissions";
import {
  getClient,
  listManagerChoices,
  type ClientSummary,
} from "@/server/work/clients";
import { listClientProjects, mayAddProject } from "@/server/work/projects";
import { AreaPage } from "../../_components/area-page";
import { toProjectRows } from "../../projects/rows";
import { ClientHeader } from "./client-header";
import { toClientUserViews } from "./client-user-rows";
import { ClientUsersSection } from "./client-users-section";
import { ClientUsersFailed, ClientUsersLoading } from "./client-users-states";
import { ProjectsFailed, ProjectsLoading } from "./projects-states";
import { ProjectsSection } from "./projects-section";

// Not the client's name: the tab must say nothing before access is checked.
export const metadata: Metadata = {
  title: "Client - Open Task",
};

type Params = Promise<{ id: string }>;

export default function ClientPage({ params }: { params: Params }) {
  return (
    <AreaPage area="clients">
      {(viewer) => <Client viewer={viewer} params={params} />}
    </AreaPage>
  );
}

async function Client({
  viewer: { actor },
  params,
}: {
  viewer: Viewer;
  params: Params;
}) {
  const { id } = await params;
  const [client, choices] = await Promise.all([
    getClient(actor, id),
    listManagerChoices(actor),
  ]);
  if (!client) notFound();
  return (
    <>
      <ClientHeader
        viewer={actor.membershipId}
        client={client}
        added={localFullDay(client.createdAt)}
        choices={choices}
      />
      {/* Only for those who may manage client users: others see no section. */}
      {can(actor, "clientUser.manage", {
        inAssignedClient: client.managers.some((m) => m.id === actor.membershipId),
      }) && (
        <Suspense fallback={<ClientUsersLoading client={client.name} />}>
          <ClientUsers actor={actor} client={client} />
        </Suspense>
      )}
      <Suspense fallback={<ProjectsLoading />}>
        <Projects actor={actor} client={client} />
      </Suspense>
    </>
  );
}

// Its own boundary: the client stays on screen if only its users fail.
async function ClientUsers({
  actor,
  client,
}: {
  actor: Viewer["actor"];
  client: ClientSummary;
}) {
  let views;
  try {
    const users = await listClientUsers(actor, client.id);
    if (!users) return null;
    views = toClientUserViews(users, new Date());
  } catch (error) {
    logFailure("client-users-failed", error);
    return <ClientUsersFailed client={client.name} />;
  }
  return (
    <ClientUsersSection
      viewer={actor.membershipId}
      client={{ id: client.id, name: client.name }}
      users={views}
    />
  );
}

// Its own boundary: the client stays on screen if only its projects fail.
async function Projects({
  actor,
  client,
}: {
  actor: Viewer["actor"];
  client: ClientSummary;
}) {
  let projects;
  try {
    projects = await listClientProjects(actor, client.id);
  } catch (error) {
    logFailure("client-projects-failed", error);
    return <ProjectsFailed />;
  }
  if (!projects) notFound();
  return (
    <ProjectsSection
      viewer={actor.membershipId}
      client={{ id: client.id, name: client.name }}
      projects={toProjectRows(projects)}
      canAdd={mayAddProject(actor, client)}
    />
  );
}
