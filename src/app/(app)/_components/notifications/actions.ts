"use server";

// What the bell, its panel and the notifications page ask of the server (E07
// S58). Each call names the membership the page was drawn for, so a page left
// open after signing in as someone else changes nothing. The server module
// reads only the actor's own rows; these only carry the answer back.
import { requireActor } from "@/server/auth/session";
import { logFailure } from "@/server/log";
import {
  getPanel,
  getUnreadCount,
  openNotification,
  readAllNotifications,
  readNotification,
  type NotificationPanel,
  type OpenOutcome,
} from "@/server/work/notifications";

type Stale = { status: "stale" | "failed" };

async function mine<T>(
  screen: unknown,
  run: (actor: Awaited<ReturnType<typeof requireActor>>) => Promise<T>,
): Promise<T | Stale> {
  const actor = await requireActor();
  if (screen !== actor.membershipId) return { status: "stale" };
  try {
    return await run(actor);
  } catch (error) {
    logFailure("notification-action-failed", error);
    return { status: "failed" };
  }
}

export async function loadUnread(
  screen: unknown,
): Promise<{ status: "ok"; unread: number } | Stale> {
  return mine(screen, async (actor) => {
    const unread = await getUnreadCount(actor);
    return unread === null
      ? ({ status: "stale" } as const)
      : ({ status: "ok", unread } as const);
  });
}

export async function loadPanel(
  screen: unknown,
): Promise<({ status: "ok" } & NotificationPanel) | Stale> {
  return mine(screen, async (actor) => {
    const panel = await getPanel(actor, new Date());
    return panel ? ({ status: "ok", ...panel } as const) : ({ status: "stale" } as const);
  });
}

export async function markRead(
  screen: unknown,
  id: unknown,
): Promise<{ status: "ok" } | { status: "gone" } | Stale> {
  return mine(screen, async (actor) =>
    (await readNotification(actor, id, new Date()))
      ? ({ status: "ok" } as const)
      : ({ status: "gone" } as const),
  );
}

export async function markAllRead(
  screen: unknown,
): Promise<{ status: "ok"; count: number } | Stale> {
  return mine(screen, async (actor) => {
    const count = await readAllNotifications(actor, new Date());
    return count === null
      ? ({ status: "stale" } as const)
      : ({ status: "ok", count } as const);
  });
}

export async function open(
  screen: unknown,
  id: unknown,
): Promise<OpenOutcome | Stale> {
  return mine(screen, async (actor) => {
    const outcome = await openNotification(actor, id, new Date());
    return outcome ?? ({ status: "stale" } as const);
  });
}
