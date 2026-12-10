"use client";

// The projects of one client (S13 mockup).
import { NoticeBanner } from "../../_components/notice-banner";
import type { ProjectRow } from "../../projects/rows";
import { ProjectList } from "../../projects/project-list";
import { useDialog } from "../use-dialog";
import { ProjectDialog } from "./project-dialog";

export function ProjectsSection({
  viewer,
  client,
  projects,
  canAdd,
}: {
  viewer: string;
  client: { id: string; name: string };
  projects: ProjectRow[];
  canAdd: boolean;
}) {
  const { notice, open, show, onNotice, onClose } = useDialog<"add">();
  return (
    <section className="section">
      <NoticeBanner notice={notice} />
      <div className="sechead">
        <h2>
          Projects <span className="count">{projects.length}</span>
        </h2>
        {canAdd && (
          <button
            className="btn btn-primary"
            type="button"
            onClick={() => show("add")}
          >
            Add project
          </button>
        )}
      </div>
      {projects.length > 0 ? (
        <ProjectList projects={projects} />
      ) : (
        <div className="empty wide">
          <h3>{canAdd ? "No projects yet" : "No projects to show"}</h3>
          <p>
            {canAdd
              ? "Add one for each engagement or service for this client."
              : "A project appears here when you own a task in it."}
          </p>
        </div>
      )}
      {open && (
        <ProjectDialog
          viewer={viewer}
          client={client}
          onNotice={onNotice}
          onClose={onClose}
        />
      )}
    </section>
  );
}
