// Saved views (E06 S52, S53): the filters and grouping a person keeps for
// Tasks, the Dashboard or My Work. A view stores the canonical task-query
// string (the same parser reads it on save and on open). It is its owner's;
// an Admin or Manager may share it with the team (S53), and then anyone
// internal who may use that page can open it, but only the creator or an Admin
// can change it. Opening a shared view never carries the creator's scope: the
// page reads the stored query with the opener's own permissions. A client user
// gets nothing. No Next.js imports.
import {
  canSave,
  checkName,
  mayShareViews,
  nameKeyOf,
  QUERY_MAX,
  viewQueryOf,
  VIEWS_MAX,
  type Surface,
  type ViewFailure,
} from "../../lib/saved-views";
import {
  forWorkspace,
  NameTakenError,
  type SavedViewRecord,
  type ScopedData,
} from "../data";
import { parseTaskQuery, serialiseTaskQuery } from "../../lib/task-query";
import { scopeFor } from "../policy/permissions";
import type { Db, WorkActor } from "./actor";
import { readAdvancedMode } from "./workspace-mode";

export interface SavedViewItem {
  id: string;
  name: string;
  surface: Surface;
  /** The canonical query string; open it with `openHref`. */
  query: string;
  /** Shared with the team. */
  shared: boolean;
  /** Who made it. */
  ownerName: string;
  /** The viewer made it. */
  mine: boolean;
  /** The viewer may rename, update or delete it: the creator, or an Admin for a shared one. */
  canChange: boolean;
  /** The viewer may share it: its creator, when an Admin or Manager. */
  canShare: boolean;
  /** The viewer may stop sharing it: its creator only. */
  canUnshare: boolean;
}

export type ViewResult =
  | { status: "saved"; view: SavedViewItem }
  | ({ status: "invalid" } & ViewFailure)
  | { status: "denied" };

const item = (actor: WorkActor, row: SavedViewRecord): SavedViewItem => {
  const mine = row.ownerId === actor.membershipId;
  return {
    id: row.id,
    name: row.name,
    surface: row.surface,
    query: row.query,
    shared: row.shared,
    ownerName: row.ownerName?.trim() || "A teammate",
    mine,
    canChange: mayChange(actor, row),
    canShare: mine && !row.shared && mayShareViews(actor.role),
    canUnshare: mine && row.shared,
  };
};

/**
 * Whether this person may keep views on this page at all: staff who may see
 * tasks (and, for the Dashboard, open it). A client user never may.
 */
function mayKeep(actor: WorkActor, surface: Surface): boolean {
  if (actor.role === "CLIENT") return false;
  if (scopeFor(actor.role, "task.view") === "none") return false;
  if (surface === "DASHBOARD") return scopeFor(actor.role, "dashboard.view") !== "none";
  return true;
}

const surfaceOk = (surface: unknown): surface is Surface =>
  surface === "TASKS" || surface === "DASHBOARD" || surface === "MY_WORK";

/**
 * Who may open a view: its owner, and anyone who may use the page once it is
 * shared. (Callers have already checked `mayKeep` for the page.)
 */
const mayOpen = (actor: WorkActor, row: SavedViewRecord) =>
  row.ownerId === actor.membershipId || row.shared;

/**
 * Who may rename, update or delete a view: the creator, or an Admin for a view
 * that is shared. (An Admin never reaches into someone's personal view.)
 */
const mayChange = (actor: WorkActor, row: SavedViewRecord) =>
  row.ownerId === actor.membershipId || (row.shared && actor.role === "ADMIN");

/**
 * The views this person has on this page: their own, then the ones other people
 * shared, each A to Z; null if they may have none.
 */
export async function listSavedViews(
  actor: WorkActor,
  surface: Surface,
  db?: Db,
): Promise<SavedViewItem[] | null> {
  if (!surfaceOk(surface) || !mayKeep(actor, surface)) return null;
  const data = forWorkspace(actor, db);
  const [own, shared] = await Promise.all([
    data.savedViews.listOwn(actor.membershipId, surface),
    data.savedViews.listShared(actor.membershipId, surface),
  ]);
  return [...own, ...shared].map((row) => item(actor, row));
}

/**
 * One view to open on this page. Null for a view that does not exist, is on
 * another page, or is someone else's and not shared: the page says the same
 * for all.
 */
export async function getSavedView(
  actor: WorkActor,
  surface: Surface,
  id: string,
  db?: Db,
): Promise<SavedViewItem | null> {
  if (!surfaceOk(surface) || !mayKeep(actor, surface)) return null;
  const row = await forWorkspace(actor, db).savedViews.get(id);
  if (!row || row.surface !== surface || !mayOpen(actor, row)) return null;
  return item(actor, row);
}

/** The view the actor may change, else null. */
async function changeable(
  actor: WorkActor,
  id: string,
  data: Pick<ScopedData, "savedViews">,
): Promise<SavedViewRecord | null> {
  if (typeof id !== "string" || id === "") return null;
  const row = await data.savedViews.get(id);
  if (!row || !mayKeep(actor, row.surface) || !mayChange(actor, row)) return null;
  return row;
}

const invalid = (failure: ViewFailure): ViewResult => ({
  status: "invalid",
  ...failure,
});

/** The query text of a request: parsed and written back canonically. */
function cleaned(surface: Surface, search: unknown): string | null {
  if (typeof search !== "string" || search.length > QUERY_MAX) return null;
  return viewQueryOf(surface, new URLSearchParams(search));
}

/**
 * In Simple mode a custom field filter is not part of what the page shows, so a
 * save never takes one from the request: a new view has none, and an update
 * keeps those the view already holds (E08 S69 mockup 22).
 */
async function inMode(
  actor: WorkActor,
  query: string,
  kept: string,
  db?: Db,
): Promise<string> {
  if (await readAdvancedMode(actor, db)) return query;
  const parsed = parseTaskQuery(new URLSearchParams(query));
  const stored = parseTaskQuery(new URLSearchParams(kept));
  return serialiseTaskQuery({ ...parsed, cf: stored.cf });
}

/**
 * Saves what the page shows now under a name; `share` (Admin and Manager only)
 * shares it with the team in the same step.
 */
export async function saveView(
  actor: WorkActor,
  surface: Surface,
  name: unknown,
  search: unknown,
  db?: Db,
  share: unknown = false,
): Promise<ViewResult> {
  if (!surfaceOk(surface) || !mayKeep(actor, surface)) return { status: "denied" };
  if (share === true && !mayShareViews(actor.role)) return { status: "denied" };
  const checked = checkName(name);
  if (!checked.ok) {
    return invalid(
      checked.error === "empty"
        ? { error: "empty" }
        : { error: "too-long", length: checked.length },
    );
  }
  const asked = cleaned(surface, search);
  if (asked === null) return invalid({ error: "nothing" });
  const query = await inMode(actor, asked, "", db);
  if (!canSave(parseTaskQuery(new URLSearchParams(query)))) {
    return invalid({ error: "nothing" });
  }
  const data = forWorkspace(actor, db);
  if ((await data.savedViews.countOwn(actor.membershipId, surface)) >= VIEWS_MAX) {
    return invalid({ error: "limit", surface });
  }
  try {
    const row = await data.savedViews.create({
      ownerId: actor.membershipId,
      surface,
      name: checked.name,
      nameKey: nameKeyOf(checked.name),
      query,
      shared: share === true,
    });
    return { status: "saved", view: item(actor, row) };
  } catch (error) {
    if (error instanceof NameTakenError) {
      return invalid({ error: "taken", name: checked.name });
    }
    throw error;
  }
}

/**
 * "Save a copy": a new personal view of the actor's own with the query of one
 * they can open: their own, or one shared with the team.
 */
export async function saveCopy(
  actor: WorkActor,
  id: string,
  name: unknown,
  db?: Db,
): Promise<ViewResult> {
  if (actor.role === "CLIENT") return { status: "denied" };
  const row = await forWorkspace(actor, db).savedViews.get(id);
  if (!row || !mayKeep(actor, row.surface) || !mayOpen(actor, row)) {
    return invalid({ error: "gone" });
  }
  return saveView(actor, row.surface, name, row.query, db);
}

/** Gives a view a new name. */
export async function renameView(
  actor: WorkActor,
  id: string,
  name: unknown,
  db?: Db,
): Promise<ViewResult> {
  if (actor.role === "CLIENT") return { status: "denied" };
  const checked = checkName(name);
  if (!checked.ok) {
    return invalid(
      checked.error === "empty"
        ? { error: "empty" }
        : { error: "too-long", length: checked.length },
    );
  }
  const data = forWorkspace(actor, db);
  const row = await changeable(actor, id, data);
  if (!row) return invalid({ error: "gone" });
  try {
    const updated = await data.savedViews.update(row.id, {
      name: checked.name,
      nameKey: nameKeyOf(checked.name),
    });
    return { status: "saved", view: item(actor, updated) };
  } catch (error) {
    if (error instanceof NameTakenError) {
      return invalid({ error: "taken", name: checked.name });
    }
    throw error;
  }
}

/** Replaces what a view holds with what the page shows now. */
export async function updateView(
  actor: WorkActor,
  id: string,
  search: unknown,
  db?: Db,
): Promise<ViewResult> {
  if (actor.role === "CLIENT") return { status: "denied" };
  const data = forWorkspace(actor, db);
  const row = await changeable(actor, id, data);
  if (!row) return invalid({ error: "gone" });
  const asked = cleaned(row.surface, search);
  const query =
    asked === null ? null : await inMode(actor, asked, row.query, db);
  if (query === null || !canSave(parseTaskQuery(new URLSearchParams(query)))) {
    return invalid({ error: "nothing" });
  }
  const updated = await data.savedViews.update(row.id, { query });
  return { status: "saved", view: item(actor, updated) };
}

/**
 * Shares a personal view with the team. Only its creator, and only an Admin or
 * Manager. Sharing again is not an error: the view is as asked.
 */
export async function shareView(
  actor: WorkActor,
  id: string,
  db?: Db,
): Promise<ViewResult> {
  if (actor.role === "CLIENT" || !mayShareViews(actor.role)) {
    return { status: "denied" };
  }
  const data = forWorkspace(actor, db);
  const row = await mineToShare(actor, id, data);
  if (!row) return invalid({ error: "gone" });
  if (row.shared) return { status: "saved", view: item(actor, row) };
  const updated = await data.savedViews.update(row.id, { shared: true });
  return { status: "saved", view: item(actor, updated) };
}

/**
 * Makes a shared view personal again. Only its creator: an Admin may delete or
 * rename someone's shared view but never takes it back from the team.
 */
export async function unshareView(
  actor: WorkActor,
  id: string,
  db?: Db,
): Promise<ViewResult> {
  if (actor.role === "CLIENT") return { status: "denied" };
  const data = forWorkspace(actor, db);
  const row = await mineToShare(actor, id, data);
  if (!row) return invalid({ error: "gone" });
  if (!row.shared) return { status: "saved", view: item(actor, row) };
  const updated = await data.savedViews.update(row.id, { shared: false });
  return { status: "saved", view: item(actor, updated) };
}

/** The actor's own view on a page they may use, else null. */
async function mineToShare(
  actor: WorkActor,
  id: string,
  data: Pick<ScopedData, "savedViews">,
): Promise<SavedViewRecord | null> {
  if (typeof id !== "string" || id === "") return null;
  const row = await data.savedViews.get(id);
  if (!row || row.ownerId !== actor.membershipId || !mayKeep(actor, row.surface)) {
    return null;
  }
  return row;
}

/** Deletes a view. "gone" if it was not there to delete. */
export async function deleteView(
  actor: WorkActor,
  id: string,
  db?: Db,
): Promise<{ status: "deleted" | "gone" | "denied" }> {
  if (actor.role === "CLIENT") return { status: "denied" };
  const data = forWorkspace(actor, db);
  const row = await changeable(actor, id, data);
  if (!row) return { status: "gone" };
  return { status: (await data.savedViews.delete(row.id)) ? "deleted" : "gone" };
}
