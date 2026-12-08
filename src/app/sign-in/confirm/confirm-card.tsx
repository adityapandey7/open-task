"use client";

import Link from "next/link";
import { unstable_rethrow } from "next/navigation";
import { useActionState } from "react";
import { Busy, Icon } from "../../_components/ui";
import { confirmSignIn } from "./actions";
import { RefusedCard } from "./refused";

type Status = "idle" | Awaited<ReturnType<typeof confirmSignIn>>;

export function ConfirmCard({ token, email }: { token: string; email: string }) {
  const [status, action, pending] = useActionState<Status>(async () => {
    try {
      return await confirmSignIn(token);
    } catch (error) {
      unstable_rethrow(error); // The redirect after signing in.
      return "failed";
    }
  }, "idle");

  if (!pending && (status === "expired" || status === "used")) {
    return <RefusedCard reason={status} />;
  }

  const failed = status === "failed" && !pending;
  return (
    <div className="card">
      {failed && (
        <div className="alert alert-danger" role="alert">
          <strong>We could not sign you in.</strong> Please try again.
        </div>
      )}
      <Icon name="enter" />
      <h1>Finish signing in</h1>
      <p>
        You are signing in as <strong>{email}</strong>.
      </p>
      <form action={action}>
        <button
          className="btn btn-primary btn-block"
          type="submit"
          disabled={pending}
        >
          {pending ? (
            <Busy>Signing in...</Busy>
          ) : failed ? (
            "Try again"
          ) : (
            "Sign in"
          )}
        </button>
      </form>
      {failed && (
        <p className="small center">
          <Link href="/sign-in">Request a new link</Link>
        </p>
      )}
      {!failed && !pending && (
        <p className="small center">
          Did not ask for this? Close this page and you will not be signed in.
        </p>
      )}
    </div>
  );
}
