// Projects as the browser gets them: dates already worded.
import { day } from "@/lib/dates";
import type { ProjectSummary } from "@/server/work/projects";

export interface ProjectRow {
  id: string;
  name: string;
  client: string;
  added: string;
}

export const toProjectRows = (projects: ProjectSummary[]): ProjectRow[] =>
  projects.map(({ id, name, client, createdAt }) => ({
    id,
    name,
    client: client.name,
    added: `Added ${day(createdAt)}`,
  }));
