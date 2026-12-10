// The client's Projects (S33 mockup): their company's Shared tasks by project.
import type { Metadata } from "next";
import Link from "next/link";
import {
  dueShort,
  isOverdue,
  pillClass,
} from "@/lib/portal";
import { localToday } from "@/lib/work-day";
import type { PortalViewer } from "@/server/auth/viewer";
import { logFailure } from "@/server/log";
import { getPortalProjects } from "@/server/portal/read";
import { PortalPage } from "../../_components/portal-page";
import { ProjectsLoading } from "../../_components/portal-states";
import { RetryButton } from "../../_components/retry-button";

export const metadata: Metadata = {
  title: "Projects - Open Task",
};

export default function PortalProjectsPage() {
  return (
    <PortalPage fallback={<ProjectsLoading />}>
      {(viewer) => <Projects viewer={viewer} />}
    </PortalPage>
  );
}

async function Projects({
  viewer: { actor, workspaceName, companyName },
}: {
  viewer: PortalViewer;
}) {
  const projects = await getPortalProjects(actor).catch((error) => {
    logFailure("portal-projects-load-failed", error);
    return "failed" as const;
  });
  const today = localToday(new Date());
  return (
    <>
      <h1>Projects</h1>
      <p className="lead">
        Work {workspaceName} has shared with {companyName}.
      </p>
      {projects === "failed" || projects === null ? (
        <div className="alert alert-danger" role="alert">
          <strong>We could not load your projects.</strong> Check your
          connection and try again.
          <div className="actions">
            <RetryButton />
          </div>
        </div>
      ) : projects.length === 0 ? (
        <section className="empty" aria-label="No shared tasks">
          <h2>Nothing has been shared with you yet</h2>
          <p>
            When {workspaceName} shares a task with you, it will appear here.
          </p>
        </section>
      ) : (
        projects.map((project, index) => {
          const name = project.name ?? "General";
          const count = project.tasks.length;
          return (
            <section className="proj" aria-label={name} key={index}>
              <div className="sechead">
                <h2>{name}</h2>
                <span className="count">
                  {count} {count === 1 ? "task" : "tasks"}
                </span>
              </div>
              <div className="taskwrap">
                <table className="tasks">
                  <caption className="sr">Shared tasks in {name}</caption>
                  <thead>
                    <tr>
                      <th className="c-id" scope="col">
                        Task
                      </th>
                      <th scope="col">Title</th>
                      <th className="c-status" scope="col">
                        Status
                      </th>
                      <th className="c-due" scope="col">
                        Due
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {project.tasks.map((task) => (
                      <tr key={task.key}>
                        <td className="cid c-id tid">{task.key}</td>
                        <td className="tt" data-id={task.key}>
                          <Link href={`/portal/tasks/${task.key}`}>
                            {task.title}
                          </Link>
                        </td>
                        <td data-l="Status">
                          <span className={pillClass(task.category)}>
                            {task.status}
                          </span>
                        </td>
                        <td data-l="Due">
                          {task.dueDate === null ? (
                            <span className="muted">No due date</span>
                          ) : isOverdue(task.dueDate, task.category, today) ? (
                            <>
                              <span className="flag">
                                {dueShort(task.dueDate)}
                              </span>{" "}
                              <span className="flag">Overdue</span>
                            </>
                          ) : (
                            dueShort(task.dueDate)
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          );
        })
      )}
    </>
  );
}
