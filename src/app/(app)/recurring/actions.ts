"use server";

// The recurring rules' writes (E08 S66). Each action reads the actor itself; the
// engine (src/server/work/recurrence.ts) checks the role, the client and every
// field again, so a person without the right is refused here as anywhere.
// `screen` is the membership the page was drawn for.
import { requireActor } from "@/server/auth/session";
import { logFailure } from "@/server/log";
import { createRule, editRule, stopRule } from "@/server/work/recurrence";

export type SavedRule =
  | { status: "ok"; id: string }
  | { status: "invalid"; errors: Record<string, string> }
  | { status: "denied" | "stopped" | "full" | "stale" | "failed" };

function shaped(
  outcome: Awaited<ReturnType<typeof createRule>>,
): SavedRule {
  switch (outcome.status) {
    case "ok":
      return { status: "ok", id: outcome.id };
    case "invalid":
      return { status: "invalid", errors: outcome.errors as Record<string, string> };
    default:
      return { status: outcome.status };
  }
}

/** Creates the rule, or (with `ruleId`) edits it for the future only. */
export async function saveRule(
  screen: unknown,
  ruleId: unknown,
  input: unknown,
): Promise<SavedRule> {
  const actor = await requireActor();
  if (screen !== actor.membershipId) return { status: "stale" };
  try {
    const now = new Date();
    return shaped(
      typeof ruleId === "string"
        ? await editRule(actor, ruleId, input, now)
        : await createRule(actor, input, now),
    );
  } catch (error) {
    logFailure("rule-action-failed", error);
    return { status: "failed" };
  }
}

export async function stopRuleAction(
  screen: unknown,
  ruleId: unknown,
): Promise<SavedRule> {
  const actor = await requireActor();
  if (screen !== actor.membershipId) return { status: "stale" };
  try {
    return shaped(await stopRule(actor, ruleId, new Date()));
  } catch (error) {
    logFailure("rule-action-failed", error);
    return { status: "failed" };
  }
}
