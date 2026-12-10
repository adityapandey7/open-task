"use client";

import Link from "next/link";
import { useActionState, useEffect, useRef, useState } from "react";
import { emailError } from "@/lib/email-address";
import { Busy, Icon } from "../_components/ui";
import { requestSignInLink, type RequestLinkResult } from "./actions";

export type Notice = "signed-out" | "required" | null;

type State = (RequestLinkResult | { status: "idle" }) & { typed: string };

async function submit(_previous: State, form: FormData): Promise<State> {
  const typed = String(form.get("email") ?? "");
  const error = emailError(typed);
  if (error) return { status: "invalid", error, typed };
  try {
    return { ...(await requestSignInLink(typed)), typed };
  } catch {
    // The request never got an answer.
    return { status: "failed", typed };
  }
}

export function SignInFlow({ notice }: { notice: Notice }) {
  // "Use a different email" starts again from an empty form.
  const [attempt, setAttempt] = useState(0);
  return (
    <SignInCard
      key={attempt}
      notice={attempt === 0 ? notice : null}
      onRestart={() => setAttempt(attempt + 1)}
    />
  );
}

function SignInCard({
  notice,
  onRestart,
}: {
  notice: Notice;
  onRestart: () => void;
}) {
  const [state, action, pending] = useActionState(submit, {
    status: "idle",
    typed: "",
  });
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (state.status === "invalid") input.current?.focus();
  }, [state]);

  if (state.status === "sent") {
    return (
      <div className="card">
        <Icon name="mail" />
        <h1>Check your email</h1>
        <p>
          If <strong>{state.email}</strong> can sign in to Open Task, a sign-in
          link is on its way.
        </p>
        <p>The link works once and expires in 15 minutes.</p>
        <p className="small">
          Nothing yet? Check your spam folder, or send the link again.
        </p>
        <form action={action}>
          <input type="hidden" name="email" value={state.email} />
          <button
            className="btn btn-secondary btn-block"
            type="submit"
            disabled={pending}
          >
            {pending ? "Sending link..." : "Send the link again"}
          </button>
        </form>
        <p className="small center">
          <Link
            href="/sign-in"
            onClick={(event) => {
              event.preventDefault();
              onRestart();
            }}
          >
            Use a different email
          </Link>
        </p>
      </div>
    );
  }

  const invalid = state.status === "invalid" && !pending;
  return (
    <div className="card">
      {state.status === "failed" && !pending && (
        <div className="alert alert-danger" role="alert">
          <strong>We could not send the link.</strong> Something went wrong on
          our side. Please try again in a minute.
        </div>
      )}
      {state.status === "idle" && notice === "signed-out" && (
        <div className="alert alert-info" role="status">
          <strong>You have signed out.</strong>
        </div>
      )}
      {state.status === "idle" && notice === "required" && (
        <div className="alert alert-warning" role="status">
          <strong>Sign in to continue.</strong> You need to be signed in to see
          that page.
        </div>
      )}
      <h1>Sign in</h1>
      <p>We will email you a link to sign in. No password needed.</p>
      <form action={action} noValidate aria-busy={pending}>
        <label htmlFor="email">Email address</label>
        <input
          ref={input}
          id="email"
          name="email"
          type="email"
          autoComplete="email"
          placeholder="you@company.com"
          // Uncontrolled, so typing before the page is interactive is kept.
          defaultValue={state.typed}
          readOnly={pending}
          aria-invalid={invalid || undefined}
          aria-describedby={invalid ? "email-error" : undefined}
        />
        {invalid && (
          <p className="error-text" id="email-error" role="alert">
            {state.error}
          </p>
        )}
        <button
          className="btn btn-primary btn-block"
          type="submit"
          disabled={pending}
        >
          {pending ? <Busy>Sending link...</Busy> : "Email me a sign-in link"}
        </button>
      </form>
      <p className="small center">
        New to Open Task? <Link href="/sign-up">Create a workspace</Link>
      </p>
    </div>
  );
}
