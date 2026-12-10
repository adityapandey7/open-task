import type { Metadata } from "next";
import Link from "next/link";
import type { Viewer } from "@/server/auth/viewer";
import { listProjects } from "@/server/work/projects";
import { AreaPage } from "../_components/area-page";
import { Denied } from "../_components/states";
import { ProjectsAreaLoading } from "./loading-projects";
import { ProjectList } from "./project-list";
import { toProjectRows } from "./rows";

export const metadata: Metadata = {
  title: "Projects - Open Task",
};

export default function ProjectsPage() {
  return (
    <AreaPage area="projects" fallback={<ProjectsAreaLoading />}>
      {(viewer) => <Projects viewer={viewer} />}
    </AreaPage>
  );
}

const EMPTY = {
  ADMIN: ["No projects yet", "Projects are added from a client page."],
  MANAGER: [
    "No projects yet",
    "Projects for your assigned clients appear here.",
  ],
  MEMBER: [
    "No projects to show",
    "A project appears here when you own a task in it.",
  ],
} as const;

async function Projects({ viewer: { actor } }: { viewer: Viewer }) {
  const projects = await listProjects(actor);
  if (!projects) return <Denied />;
  const role = actor.role as keyof typeof EMPTY;
  const [title, text] = EMPTY[role];
  const goToClients = (style: string) => (
    <Link className={`btn ${style}`} href="/clients">
      Go to Clients
    </Link>
  );
  const count = projects.length;

  return (
    <>
      <div className="phead">
        <div>
          <h1>Projects</h1>
          {count > 0 && (
            <p>
              {count} {count === 1 ? "project" : "projects"}.
              {role !== "MEMBER" && " To add one, open its client."}
            </p>
          )}
        </div>
        {count > 0 && role === "ADMIN" && goToClients("btn-secondary")}
      </div>
      {count > 0 ? (
        <ProjectList projects={toProjectRows(projects)} withClient />
      ) : (
        <div className="empty wide">
          <h2>{title}</h2>
          <p>{text}</p>
          {role !== "MEMBER" && goToClients("btn-primary")}
        </div>
      )}
    </>
  );
}
