"use server";

// Public: signing up has no actor yet. Next checks the Origin of every server
// function call (CSRF protection).
import { headers } from "next/headers";
import { after } from "next/server";
import { checkSignUpForm, type SignUpErrors } from "@/lib/sign-up";
import { TERMS_VERSION } from "@/lib/terms";
import { checkLinkRequest } from "@/server/auth/limits";
import { prepareSignUpEmail } from "@/server/auth/sign-up";
import { logFailure } from "@/server/log";

export type SignUpRequestResult =
  /** `termsVersion`: the one in force, which a page opened earlier may not know. */
  | { status: "invalid"; errors: SignUpErrors; termsVersion?: number }
  | { status: "failed" }
  | { status: "sent"; email: string };

/** Answers the same way whether or not the address has an account. */
export async function requestSignUp(
  input: unknown,
): Promise<SignUpRequestResult> {
  const check = checkSignUpForm(input);
  if (check.status === "malformed") return { status: "failed" };
  if (check.status === "invalid") {
    return {
      status: "invalid",
      errors: check.errors,
      termsVersion: TERMS_VERSION,
    };
  }

  try {
    // The limits (S101) count known and unknown addresses alike.
    const verdict = await checkLinkRequest(
      "sign-up",
      check.details.email,
      (await headers()).get("x-forwarded-for"),
    );
    if (verdict === "refuse") return { status: "failed" };
    const deliver = await prepareSignUpEmail(check.details);
    after(async () => {
      try {
        if (verdict === "send") await deliver();
      } catch (failure) {
        // Not reported to the caller: which work failed depends on the address.
        logFailure("sign-up-email-not-sent", failure);
      }
    });
  } catch (failure) {
    logFailure("sign-up-request-failed", failure);
    return { status: "failed" };
  }
  return { status: "sent", email: check.details.email };
}
