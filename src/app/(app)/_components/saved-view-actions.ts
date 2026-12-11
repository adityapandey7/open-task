"use server";

// What the Views menu and its dialogs ask of the server (S52). Each call names
// the membership the page was drawn for, so a page left open after signing in
// as someone else changes nothing. The server module decides who may do what;
// these only carry the answer back.
import { requireActor } from "@/server/auth/session";
import { logFailure } from "@/server/log";
import {
  deleteView,
  listSavedViews,
  renameView,
  saveCopy,
  saveView,
  shareView,
  unshareView,
  updateView,
  type SavedViewItem,
  type ViewResult,
} from "@/server/work/saved-views";
import { isSurface } from "@/lib/saved-views";

export type ViewsLoad =
  | { status: "ok"; views: SavedViewItem[] }
  | { status: "stale" | "failed" };

export type ViewChange = ViewResult | { status: "stale" | "failed" | "gone" };

export async function loadViews(
  screen: unknown,
  surface: unknown,
): Promise<ViewsLoad> {
  const actor = await requireActor();
  if (screen !== actor.membershipId || !isSurface(surface)) {
    return { status: "stale" };
  }
  try {
    const views = await listSavedViews(actor, surface);
    return views ? { status: "ok", views } : { status: "stale" };
  } catch (error) {
    logFailure("saved-views-failed", error);
    return { status: "failed" };
  }
}

async function change(
  screen: unknown,
  run: (actor: Awaited<ReturnType<typeof requireActor>>) => Promise<ViewChange>,
): Promise<ViewChange> {
  const actor = await requireActor();
  if (screen !== actor.membershipId) return { status: "stale" };
  try {
    return await run(actor);
  } catch (error) {
    logFailure("saved-views-failed", error);
    return { status: "failed" };
  }
}

export async function saveViewAction(
  screen: unknown,
  surface: unknown,
  name: unknown,
  search: unknown,
  share: unknown = false,
): Promise<ViewChange> {
  return change(screen, async (actor) =>
    isSurface(surface)
      ? saveView(actor, surface, name, search, undefined, share === true)
      : { status: "stale" },
  );
}

export async function shareViewAction(
  screen: unknown,
  id: unknown,
): Promise<ViewChange> {
  return change(screen, (actor) => shareView(actor, String(id)));
}

export async function unshareViewAction(
  screen: unknown,
  id: unknown,
): Promise<ViewChange> {
  return change(screen, (actor) => unshareView(actor, String(id)));
}

export async function saveCopyAction(
  screen: unknown,
  id: unknown,
  name: unknown,
): Promise<ViewChange> {
  return change(screen, (actor) => saveCopy(actor, String(id), name));
}

export async function renameViewAction(
  screen: unknown,
  id: unknown,
  name: unknown,
): Promise<ViewChange> {
  return change(screen, (actor) => renameView(actor, String(id), name));
}

export async function updateViewAction(
  screen: unknown,
  id: unknown,
  search: unknown,
): Promise<ViewChange> {
  return change(screen, (actor) => updateView(actor, String(id), search));
}

export async function deleteViewAction(
  screen: unknown,
  id: unknown,
): Promise<{ status: "deleted" | "gone" | "denied" | "stale" | "failed" }> {
  const actor = await requireActor();
  if (screen !== actor.membershipId) return { status: "stale" };
  try {
    return await deleteView(actor, String(id));
  } catch (error) {
    logFailure("saved-views-failed", error);
    return { status: "failed" };
  }
}
