"use server";

import { redeemEmailLink } from "@/server/auth/details";

/**
 * The only step that uses up a link to a new address (E11 S142). A POST, so Next
 * checks its Origin. It signs nobody in: the person signs in with the new address.
 */
export async function confirmEmail(token: unknown) {
  return redeemEmailLink(token);
}
