// What a page does with `savedView=` in its address (S52), before it reads any
// tasks: a view of the viewer's own on this page is opened (a link with nothing
// but the marker goes to the view's own filters); anything else, whether the
// view was deleted, is on another page or belongs to someone else, is "not
// available" and says no more than that.
import { redirect } from "next/navigation";
import { canSave, openHref, type Surface } from "@/lib/saved-views";
import type { TaskQuery } from "@/lib/task-query";
import type { WorkActor } from "@/server/work/actor";
import { getSavedView, type SavedViewItem } from "@/server/work/saved-views";

export interface OpenedView {
  opened: SavedViewItem | null;
  unavailable: boolean;
}

export async function resolveView(
  actor: WorkActor,
  surface: Surface,
  query: TaskQuery,
): Promise<OpenedView> {
  if (!query.savedView) return { opened: null, unavailable: false };
  const view = await getSavedView(actor, surface, query.savedView);
  if (!view) return { opened: null, unavailable: true };
  // Only the marker: restore what the view holds. A stored view always holds
  // something, so this cannot send the browser round in a circle.
  if (!canSave(query) && view.query !== "") redirect(openHref(surface, view));
  return { opened: view, unavailable: false };
}

/** The address's query as the page's controls see it: the marker only if it opened a view. */
export const withMarker = (query: TaskQuery, view: OpenedView): TaskQuery => ({
  ...query,
  savedView: view.opened?.id ?? null,
});
