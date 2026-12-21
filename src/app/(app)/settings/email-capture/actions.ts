"use server";

// The Email capture page's writes. The action reads the actor itself, the work
// functions check capture.manage (Admin only) and the database again, and
// `screen` is the membership the page was rendered for. A token is never put in
// a log line: only the short failure code is.
import { requireActor } from "@/server/auth/session";
import { logFailure } from "@/server/log";
import {
  addSender,
  removeSender,
  rotateAddress,
  setAddressActive,
  type AddressOutcome,
  type AddSenderOutcome,
  type RemoveSenderOutcome,
} from "@/server/work/capture";

type Stopped = { status: "stale" } | { status: "failed" };

export async function setAddressActiveAction(
  screen: unknown,
  target: unknown,
  on: unknown,
): Promise<AddressOutcome | Stopped> {
  const actor = await requireActor();
  if (screen !== actor.membershipId) return { status: "stale" };
  try {
    const { addressId, projectId } = (target ?? {}) as Record<string, unknown>;
    return await setAddressActive(actor, { addressId, projectId }, on);
  } catch (error) {
    logFailure("capture-address-toggle-failed", error);
    return { status: "failed" };
  }
}

export async function rotateAddressAction(
  screen: unknown,
  addressId: unknown,
): Promise<AddressOutcome | Stopped> {
  const actor = await requireActor();
  if (screen !== actor.membershipId) return { status: "stale" };
  try {
    return await rotateAddress(actor, addressId);
  } catch (error) {
    logFailure("capture-address-rotate-failed", error);
    return { status: "failed" };
  }
}

export async function addSenderAction(
  screen: unknown,
  input: unknown,
): Promise<AddSenderOutcome | Stopped> {
  const actor = await requireActor();
  if (screen !== actor.membershipId) return { status: "stale" };
  try {
    const { kind, value, mapTo } = (input ?? {}) as Record<string, unknown>;
    return await addSender(actor, { kind, value, mapTo });
  } catch (error) {
    logFailure("capture-sender-add-failed", error);
    return { status: "failed" };
  }
}

export async function removeSenderAction(
  screen: unknown,
  id: unknown,
): Promise<RemoveSenderOutcome | Stopped> {
  const actor = await requireActor();
  if (screen !== actor.membershipId) return { status: "stale" };
  try {
    return await removeSender(actor, id);
  } catch (error) {
    logFailure("capture-sender-remove-failed", error);
    return { status: "failed" };
  }
}
