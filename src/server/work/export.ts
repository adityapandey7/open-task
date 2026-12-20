// Exporting a view of the task list (E09 S78; S79 adds PDF to the same read).
// The file holds exactly what the list shows this viewer for this address: the
// same permitted filter (the viewer's own scope ANDed last), the same order,
// read by keyset in pages of 1,000 and cut at 5,000 tasks. Admin and Manager
// only; a Manager's file therefore holds only assigned clients. No Next.js
// imports.
import {
  EXPORT_CAP,
  EXPORT_PAGE_SIZE,
  type ExportSource,
} from "../../lib/export-file";
import { parseTaskQuery, type RawQuery } from "../../lib/task-query";
import { forWorkspace, type ExportCursor } from "../data";
import { scopeFor } from "../policy/permissions";
import type { Db, WorkActor } from "./actor";
import {
  filterOptions,
  permittedFilter,
  usableConditions,
} from "./task-query";

export type ExportOpened =
  | { status: "denied" }
  | {
      status: "ok";
      /** Tasks the view holds. */
      total: number;
      /** Tasks the file will hold: `total`, or the cap. */
      count: number;
      capped: boolean;
      /** The tasks, a page at a time, in the order of the list. */
      pages: () => AsyncGenerator<ExportSource[]>;
    };

/** Whether the role may export at all (scopeFor, as the areas decide). */
export const mayExport = (actor: Pick<WorkActor, "role">) =>
  actor.role !== "CLIENT" && scopeFor(actor.role, "export.manage") !== "none";

/**
 * The tasks of the view an address names, ready to be read page by page. Counts
 * first so the caller knows (before it sends anything) how many rows and whether
 * the cap cuts them; the rows are read when `pages()` is iterated.
 */
export async function openExport(
  actor: WorkActor,
  raw: RawQuery,
  now: Date,
  db?: Db,
): Promise<ExportOpened> {
  if (!mayExport(actor)) return { status: "denied" };
  const data = forWorkspace(actor, db);
  const options = await filterOptions(actor, db);
  if (!options) return { status: "denied" };
  const query = parseTaskQuery(raw);
  const { conditions } = usableConditions(query, now, options);
  const filter = await permittedFilter(actor, conditions, data);
  if (!filter) return { status: "denied" };
  const total = await data.tasks.count(filter);
  const count = Math.min(total, EXPORT_CAP);
  const latestFirst = query.order === "latest";
  return {
    status: "ok",
    total,
    count,
    capped: total > EXPORT_CAP,
    pages: async function* () {
      let after: ExportCursor | null = null;
      let left = EXPORT_CAP;
      while (left > 0) {
        const rows = await data.tasks.exportRows(filter, {
          latestFirst,
          after,
          take: Math.min(EXPORT_PAGE_SIZE, left),
        });
        if (rows.length === 0) return;
        yield rows;
        left -= rows.length;
        if (rows.length < EXPORT_PAGE_SIZE) return;
        const last = rows[rows.length - 1];
        after = { dueDate: last.dueDate, number: last.number };
      }
    },
  };
}
