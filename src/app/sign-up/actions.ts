"use server";

// Public: signing up has no actor yet. Next checks the Origin of every server
// function call (CSRF protection).
import { after } from "next/server";
import { checkSignUp, type SignUpErrors } from "@/lib/sign-up";
import { prepareSignUpEmail } from "@/server/auth/sign-up";
import { logFailure } from "@/server/log";

export type SignUpRequestResult =
  | { status: "invalid"; errors: SignUpErrors }
  | { status: "failed" }
  | { status: "sent"; email: string };

/** Answers the same way whether or not the address has an account. */
export async function requestSignUp(
  input: unknown,
): Promise<SignUpRequestResult> {
  const check = checkSignUp(input);
  if (check.status === "malformed") return { status: "failed" };
  if (check.status === "invalid") {
    return { status: "invalid", errors: check.errors };
  }

  try {
    const deliver = await prepareSignUpEmail(check.details);
    after(async () => {
      try {
        await deliver();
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
