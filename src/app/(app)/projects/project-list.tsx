import Link from "next/link";
import type { ProjectRow } from "./rows";

export function ProjectList({
  projects,
  withClient = false,
}: {
  projects: ProjectRow[];
  /** The client column, left empty on a client's own page. */
  withClient?: boolean;
}) {
  return (
    <ul className="rows">
      {projects.map((project) => (
        <li className="row" key={project.id}>
          <div>
            <Link href={`/projects/${project.id}`}>{project.name}</Link>
          </div>
          <div className="meta">{withClient && project.client}</div>
          <div className="meta">{project.added}</div>
        </li>
      ))}
    </ul>
  );
}
