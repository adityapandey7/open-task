// A workspace's task statuses. They are rows, so that S23 can let an Admin edit
// them; code that counts or colours tasks goes by category, never by name. The
// status tasks are sent to for review is the one with role REVIEW, the one
// they move to when changes are requested has role CHANGES, and the one while
// the client decides has role CLIENT_REVIEW.
import type { NewStatus, ScopedData, StatusRecord, StatusRole } from "../data";

export const DEFAULT_STATUSES: readonly Required<NewStatus>[] = (
  [
    ["Not started", "NOT_STARTED"],
    ["In progress", "ACTIVE"],
    ["Under review", "ACTIVE", "REVIEW"],
    ["Waiting for client", "WAITING", "CLIENT_REVIEW"],
    ["Changes requested", "WAITING", "CHANGES"],
    ["Parked", "PARKED"],
    ["Completed", "DONE"],
  ] as readonly (
    | readonly [string, NewStatus["category"]]
    | readonly [string, NewStatus["category"], StatusRole]
  )[]
).map(([name, category, role], index) => ({
  name,
  category,
  role: role ?? null,
  position: index + 1,
}));

/**
 * The workspace's statuses in order, adding the defaults the first time. Safe
 * to run at once from two requests: names are unique.
 */
export async function workspaceStatuses(
  data: Pick<ScopedData, "statuses">,
): Promise<StatusRecord[]> {
  const existing = await data.statuses.list();
  if (existing.length > 0) return existing;
  await data.statuses.createMany([...DEFAULT_STATUSES]);
  return data.statuses.list();
}

/** What a new task gets unless something else is chosen. */
export const defaultStatus = (statuses: StatusRecord[]) =>
  statuses.find((status) => status.category === "NOT_STARTED") ?? statuses[0];

/** The status that does this job, whatever it is called; never found by name. */
export const statusWithRole = (statuses: StatusRecord[], role: StatusRole) =>
  statuses.find((status) => status.role === role) ?? null;
