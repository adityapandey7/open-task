"use server";

// Next checks the Origin of every server function call (CSRF protection).
import { headers } from "next/headers";
import { after } from "next/server";
import { emailError, normalizeEmail } from "@/lib/email-address";
import { checkLinkRequest } from "@/server/auth/limits";
import { prepareSignInLink } from "@/server/auth/links";
import { logFailure } from "@/server/log";

export type RequestLinkResult =
  | { status: "invalid"; error: string }
  | { status: "failed" }
  | { status: "sent"; email: string };

/** Answers the same way whether or not the address belongs to anyone. */
export async function requestSignInLink(
  address: unknown,
): Promise<RequestLinkResult> {
  if (typeof address !== "string") return { status: "failed" };
  const error = emailError(address);
  if (error) return { status: "invalid", error };

  try {
    // The limits (S101) count known and unknown addresses alike.
    const verdict = await checkLinkRequest(
      "sign-in",
      address,
      (await headers()).get("x-forwarded-for"),
    );
    if (verdict === "refuse") return { status: "failed" };
    const deliver = await prepareSignInLink(address);
    after(async () => {
      try {
        if (verdict === "send") await deliver();
      } catch (failure) {
        // Never reported to the caller: it can only happen for a known address.
        logFailure("link-not-sent", failure);
      }
    });
  } catch (failure) {
    logFailure("link-request-failed", failure);
    return { status: "failed" };
  }
  return { status: "sent", email: normalizeEmail(address) };
}
