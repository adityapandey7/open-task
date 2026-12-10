// Who is looking, and at which workspace: the one place signed-in pages ask.
import { redirect } from "next/navigation";
import { cache } from "react";
import { forWorkspace } from "../data";
import { requireActor, type Actor } from "./session";

export const PORTAL_PATH = "/portal";

export interface Viewer {
  actor: Actor;
  workspaceName: string;
}

/**
 * Once per request, for the staff side of the app. A visitor without an active
 * membership is sent to sign in; a client user, who has no staff page, to the
 * portal.
 */
export const requireViewer = cache(async (): Promise<Viewer> => {
  const actor = await requireActor();
  if (actor.role === "CLIENT") redirect(PORTAL_PATH);
  const { name } = await forWorkspace(actor).workspace.get();
  return { actor, workspaceName: name };
});

export interface PortalViewer {
  actor: Actor & { clientId: string };
  workspaceName: string;
  /** The client company of the viewer: the only one they ever see. */
  companyName: string;
}

/**
 * Once per request, for the portal. Anyone who is not a client user goes to
 * their own Home; a visitor who is not signed in goes to sign in.
 */
export const requirePortalViewer = cache(async (): Promise<PortalViewer> => {
  const actor = await requireActor();
  if (actor.role !== "CLIENT" || actor.clientId === null) redirect("/home");
  const data = forWorkspace(actor);
  const [{ name: workspaceName }, { name: companyName }] = await Promise.all([
    data.workspace.get(),
    data.clients.get(actor.clientId),
  ]);
  return {
    actor: { ...actor, clientId: actor.clientId },
    workspaceName,
    companyName,
  };
});
