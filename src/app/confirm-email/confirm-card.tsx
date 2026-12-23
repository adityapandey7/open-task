"use client";

// Mockup state 8 of E11 S142: ready, working, failed and done.
import { useActionState } from "react";
import { Busy, Icon } from "../_components/ui";
import { confirmEmail } from "./actions";
import { RefusedCard, ToSignIn } from "./refused";

type State = { status: "idle" } | Awaited<ReturnType<typeof confirmEmail>>;

export function ConfirmCard({
  token,
  email,
  businessName,
}: {
  token: string;
  email: string;
  businessName: string;
}) {
  const [state, action, pending] = useActionState<State>(
    async () => {
      try {
        return await confirmEmail(token);
      } catch {
        return { status: "failed" };
      }
    },
    { status: "idle" },
  );

  if (!pending && state.status === "changed") {
    return (
      <div className="card" role="status">
        <Icon name="check" />
        <h1>Your address is changed</h1>
        <p>
          Sign in with <strong>{state.email}</strong> from now on. You have been
          signed out everywhere.
        </p>
        <ToSignIn>Sign in</ToSignIn>
      </div>
    );
  }
  if (!pending && state.status !== "idle" && state.status !== "failed" && state.status !== "changed") {
    return <RefusedCard link={state} />;
  }

  const failed = state.status === "failed" && !pending;
  return (
    <div className="card">
      {failed && (
        <div className="alert alert-danger" role="alert">
          <strong>We could not change the address.</strong> Nothing changed. Please
          try again.
        </div>
      )}
      <Icon name="mail" />
      <h1>Confirm your new address</h1>
      <p>
        From now on you sign in to {businessName} with <strong>{email}</strong>.
        Your old address stops working, and you are signed out everywhere.
      </p>
      <form action={action}>
        <button className="btn btn-primary btn-block" type="submit" disabled={pending}>
          {pending ? <Busy>Changing...</Busy> : failed ? "Try again" : "Use this address"}
        </button>
      </form>
      {!failed && !pending && (
        <p className="small center">
          Did not ask for this? Close this page and nothing changes.
        </p>
      )}
    </div>
  );
}
