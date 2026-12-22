"use server";

// The Export page's calls (E11 S91). Each reads the actor itself (a lost session
// is answered, not redirected, so the page can say so), and `screen` is the
// membership the page was rendered for. The server functions check the role again.
import { getActor } from "@/server/auth/session";
import { forWorkspace } from "@/server/data";
import { logFailure } from "@/server/log";
import {
  openWorkspaceExport,
  requestWorkspaceExport,
  type ExportRead,
  type RequestOutcome,
} from "@/server/work/workspace-export";

type Stopped =
  | { status: "signed-out" }
  | { status: "stale-screen" }
  | { status: "failed" };

async function who(screen: unknown) {
  const actor = await getActor();
  if (!actor) return { stopped: { status: "signed-out" } as Stopped };
  if (actor.role === "CLIENT" || screen !== actor.membershipId) {
    return { stopped: { status: "stale-screen" } as Stopped };
  }
  return { actor };
}

export async function requestExport(screen: unknown): Promise<RequestOutcome | Stopped> {
  const asked = await who(screen);
  if (!asked.actor) return asked.stopped;
  try {
    return await requestWorkspaceExport(asked.actor);
  } catch (error) {
    logFailure("workspace-export-request-failed", error);
    return { status: "failed" };
  }
}

export async function readExport(screen: unknown): Promise<ExportRead | Stopped> {
  const asked = await who(screen);
  if (!asked.actor) return asked.stopped;
  try {
    const { name } = await forWorkspace(asked.actor).workspace.get();
    return await openWorkspaceExport(asked.actor, name);
  } catch (error) {
    logFailure("workspace-export-read-failed", error);
    return { status: "failed" };
  }
}
