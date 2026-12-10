"use client";

import Link from "next/link";
import { unstable_rethrow } from "next/navigation";
import { useActionState } from "react";
import type { SignUpDetails } from "@/lib/sign-up";
import { Busy, Icon } from "../../_components/ui";
import { confirmSignUp } from "./actions";
import { RefusedCard } from "./refused";

type Status = "idle" | Awaited<ReturnType<typeof confirmSignUp>>;

export function ConfirmCard({
  token,
  details,
}: {
  token: string;
  details: SignUpDetails;
}) {
  const [status, action, pending] = useActionState<Status>(async () => {
    try {
      return await confirmSignUp(token);
    } catch (error) {
      unstable_rethrow(error); // The redirect after creating the workspace.
      return "failed";
    }
  }, "idle");

  if (!pending) {
    if (status === "expired" || status === "used") {
      return <RefusedCard status={status} />;
    }
    if (status === "has-account") {
      return <RefusedCard status={status} email={details.email} />;
    }
  }

  const failed = status === "failed" && !pending;
  return (
    <div className="card">
      {failed && (
        <div className="alert alert-danger" role="alert">
          <strong>We could not create your workspace.</strong> Nothing was
          created. Please try again.
        </div>
      )}
      <Icon name="enter" />
      <h1>Confirm your new workspace</h1>
      <p>Check these details. You will be the Admin of this workspace.</p>
      <dl className="details">
        <dt>Business name</dt>
        <dd>{details.businessName}</dd>
        <dt>Your name</dt>
        <dd>{details.name}</dd>
        <dt>Work email</dt>
        <dd>{details.email}</dd>
      </dl>
      <form action={action}>
        <button
          className="btn btn-primary btn-block"
          type="submit"
          disabled={pending}
        >
          {pending ? (
            <Busy>Creating workspace...</Busy>
          ) : failed ? (
            "Try again"
          ) : (
            "Create workspace"
          )}
        </button>
      </form>
      {failed && (
        <p className="small center">
          <Link href="/sign-up">Start again</Link>
        </p>
      )}
      {!failed && !pending && (
        <p className="small center">
          Details wrong? <Link href="/sign-up">Start again</Link>. Did not ask
          for this? Close this page and nothing will be created.
        </p>
      )}
    </div>
  );
}
