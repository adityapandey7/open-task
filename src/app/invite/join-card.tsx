"use client";

import { unstable_rethrow } from "next/navigation";
import { useActionState, useEffect, useRef } from "react";
import { withArticle } from "@/lib/invite";
import { checkPersonName } from "@/lib/sign-up";
import { Busy, Icon } from "../_components/ui";
import { acceptInvite } from "./actions";
import { RefusedCard } from "./refused";

type Result = Awaited<ReturnType<typeof acceptInvite>> | { status: "idle" };
type State = Result & { typed: string };

export function JoinCard({
  token,
  businessName,
  inviterName,
  email,
  role,
  clientName,
}: {
  token: string;
  businessName: string;
  inviterName: string;
  email: string;
  role: string;
  /** Set for a client invitation: the company they will be a client of. */
  clientName: string | null;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [state, action, pending] = useActionState(
    async (_previous: State, form: FormData): Promise<State> => {
      const typed = String(form.get("name") ?? "");
      const check = checkPersonName(typed);
      if (check.status === "invalid") {
        return { status: "invalid", error: check.error, typed };
      }
      try {
        const result = await acceptInvite(token, typed);
        // The page itself explains this one.
        if (result.status === "signed-in-other") window.location.reload();
        return { ...result, typed };
      } catch (error) {
        unstable_rethrow(error); // The redirect after joining.
        return { status: "failed", typed };
      }
    },
    { status: "idle", typed: "" },
  );

  useEffect(() => {
    if (state.status === "invalid") input.current?.focus();
  }, [state]);

  if (!pending) {
    const client = clientName !== null;
    if (state.status === "expired") return <RefusedCard status="expired" />;
    if (state.status === "used") {
      return <RefusedCard status="used" client={client} />;
    }
    if (state.status === "has-account") {
      return <RefusedCard status="has-account" email={email} client={client} />;
    }
  }

  const failed = state.status === "failed" && !pending;
  const invalid = state.status === "invalid" && !pending;
  return (
    <div className="card">
      {failed && (
        <div className="alert alert-danger" role="alert">
          <strong>
            {clientName
              ? "We could not add you."
              : "We could not add you to the workspace."}
          </strong>{" "}
          Please try again.
        </div>
      )}
      <Icon name="enter" />
      <h1>Join {businessName}</h1>
      {clientName ? (
        <>
          <p>
            <strong>{inviterName}</strong> invited <strong>{email}</strong> to
            join as a client of <strong>{clientName}</strong>.
          </p>
          <p>You will see only the work {businessName} shares with you.</p>
        </>
      ) : (
        <p>
          <strong>{inviterName}</strong> invited <strong>{email}</strong> to
          join as {withArticle(role).split(" ")[0]} <strong>{role}</strong>.
        </p>
      )}
      <form action={action} noValidate aria-busy={pending}>
        <label htmlFor="name">Your name</label>
        <input
          ref={input}
          id="name"
          name="name"
          type="text"
          autoComplete="name"
          // Uncontrolled, so typing before the page is interactive is kept.
          defaultValue={state.typed}
          readOnly={pending}
          aria-invalid={invalid || undefined}
          aria-describedby={invalid ? "name-error" : undefined}
        />
        {state.status === "invalid" && invalid && (
          <p className="error-text" id="name-error" role="alert">
            {state.error}
          </p>
        )}
        <button
          className="btn btn-primary btn-block"
          type="submit"
          disabled={pending}
        >
          {pending ? (
            <Busy>Joining...</Busy>
          ) : failed ? (
            "Try again"
          ) : clientName ? (
            "Join"
          ) : (
            "Join workspace"
          )}
        </button>
      </form>
      <p className="small center">
        Not expecting this? Close this page and nothing will happen.
      </p>
    </div>
  );
}
