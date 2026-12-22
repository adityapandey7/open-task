// Projects as the browser gets them: dates already worded.
import { localDay } from "@/lib/dates";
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
    added: `Added ${localDay(createdAt)}`,
  }));
