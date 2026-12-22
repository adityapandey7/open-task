"use client";

import Link from "next/link";
import { useActionState, useEffect, useRef, useState } from "react";
import { PRIVACY_NOTICE_PATH } from "@/lib/privacy-notice";
import { checkSignUp, type SignUpDetails } from "@/lib/sign-up";
import { TERMS_MISSING, TERMS_PATH, TERMS_VERSION } from "@/lib/terms";
import { Busy, Icon } from "../_components/ui";
import { requestSignUp, type SignUpRequestResult } from "./actions";

/** `terms`: the version of the Terms the box was ticked for, "" if it was not. */
type Typed = SignUpDetails & { terms: string };

type State = (SignUpRequestResult | { status: "idle" }) & {
  typed: Typed;
  /** The Terms in force, as far as this page knows: what its box stands for. */
  terms: number;
};

const EMPTY: Typed = { businessName: "", name: "", email: "", terms: "" };
const TERMS_ID = "sign-up-terms";

// In the order they appear, which decides where focus goes.
const FIELDS = [
  {
    key: "businessName",
    id: "sign-up-business",
    label: "Business name",
    type: "text",
    autoComplete: "organization",
  },
  {
    key: "name",
    id: "sign-up-name",
    label: "Your name",
    type: "text",
    autoComplete: "name",
  },
  {
    key: "email",
    id: "sign-up-email",
    label: "Work email",
    type: "email",
    autoComplete: "email",
    placeholder: "you@company.com",
  },
] as const;

async function submit(previous: State, form: FormData): Promise<State> {
  const field = (key: keyof Typed) => String(form.get(key) ?? "");
  const typed = {
    businessName: field("businessName"),
    name: field("name"),
    email: field("email"),
    terms: field("terms"),
  };
  const { terms } = previous;
  const check = checkSignUp(typed);
  // Whether a ticked box is for the Terms in force is the server's to say.
  if (check.status === "invalid" || !typed.terms) {
    const errors = {
      ...(check.status === "invalid" ? check.errors : {}),
      ...(typed.terms ? {} : { terms: TERMS_MISSING }),
    };
    return { status: "invalid", errors, typed, terms };
  }
  try {
    const result = await requestSignUp(typed);
    const newer = result.status === "invalid" ? result.termsVersion : undefined;
    return { ...result, typed, terms: newer ?? terms };
  } catch {
    // The request never got an answer.
    return { status: "failed", typed, terms };
  }
}

export function SignUpFlow() {
  // "Change your details" starts again from an empty form.
  const [attempt, setAttempt] = useState(0);
  return (
    <SignUpCard key={attempt} onRestart={() => setAttempt(attempt + 1)} />
  );
}

function SignUpCard({ onRestart }: { onRestart: () => void }) {
  const [state, action, pending] = useActionState(submit, {
    status: "idle",
    typed: EMPTY,
    terms: TERMS_VERSION,
  });
  const form = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (state.status !== "invalid") return;
    const first = FIELDS.find(({ key }) => state.errors[key]);
    const id = first?.id ?? TERMS_ID;
    form.current?.querySelector<HTMLElement>(`#${id}`)?.focus();
  }, [state]);

  if (state.status === "sent") {
    return (
      <div className="card">
        <Icon name="mail" />
        <h1>Check your email</h1>
        <p>
          We are sending an email to <strong>{state.email}</strong>. Follow the
          steps in it to continue.
        </p>
        <p>Confirmation links work once and expire in 15 minutes.</p>
        <p className="small">
          Nothing yet? Check your spam folder, or send the email again.
        </p>
        <form action={action}>
          {FIELDS.map(({ key }) => (
            <input key={key} type="hidden" name={key} value={state.typed[key]} />
          ))}
          <input type="hidden" name="terms" value={state.typed.terms} />
          <button
            className="btn btn-secondary btn-block"
            type="submit"
            disabled={pending}
          >
            {pending ? "Sending..." : "Send the email again"}
          </button>
        </form>
        <p className="small center">
          <Link
            href="/sign-up"
            onClick={(event) => {
              event.preventDefault();
              onRestart();
            }}
          >
            Change your details
          </Link>
        </p>
      </div>
    );
  }

  const errors = state.status === "invalid" && !pending ? state.errors : {};
  return (
    <div className="card">
      {state.status === "failed" && !pending && (
        <div className="alert alert-danger" role="alert">
          <strong>We could not send the link.</strong> Something went wrong on
          our side. Please try again in a minute.
        </div>
      )}
      <h1>Create your workspace</h1>
      <p>
        For your business and team. You will be its Admin. We will email you a
        link to confirm your address.
      </p>
      <form ref={form} action={action} noValidate aria-busy={pending}>
        {FIELDS.map((field) => {
          const error = errors[field.key];
          return (
            <div key={field.key}>
              <label htmlFor={field.id}>{field.label}</label>
              <input
                id={field.id}
                name={field.key}
                type={field.type}
                autoComplete={field.autoComplete}
                placeholder={
                  "placeholder" in field ? field.placeholder : undefined
                }
                // Uncontrolled, so typing before the page is interactive is kept.
                defaultValue={state.typed[field.key]}
                readOnly={pending}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? `${field.id}-error` : undefined}
              />
              {error && (
                <p className="error-text" id={`${field.id}-error`} role="alert">
                  {error}
                </p>
              )}
            </div>
          );
        })}
        <div className="pnconsent suterms">
          <input
            id={TERMS_ID}
            name="terms"
            type="checkbox"
            value={state.terms}
            // Never ticked in advance; kept only for the version it was for.
            defaultChecked={state.typed.terms === String(state.terms)}
            // A checkbox has no read-only state.
            onClick={(event) => {
              if (pending) event.preventDefault();
            }}
            aria-disabled={pending || undefined}
            aria-invalid={errors.terms ? true : undefined}
            aria-describedby={errors.terms ? `${TERMS_ID}-error` : undefined}
          />
          <label htmlFor={TERMS_ID}>
            I agree to the{" "}
            <a href={TERMS_PATH} target="_blank" rel="noopener">
              Terms of use<span className="sr"> (opens in a new tab)</span>
            </a>{" "}
            for my business.
          </label>
        </div>
        {errors.terms && (
          <p className="error-text" id={`${TERMS_ID}-error`} role="alert">
            {errors.terms}
          </p>
        )}
        <p className="small suprivacy">
          How we handle personal data is in the{" "}
          <a href={PRIVACY_NOTICE_PATH} target="_blank" rel="noopener">
            Privacy notice<span className="sr"> (opens in a new tab)</span>
          </a>
          .
        </p>
        <button
          className="btn btn-primary btn-block"
          type="submit"
          disabled={pending}
        >
          {pending ? (
            <Busy>Sending link...</Busy>
          ) : (
            "Email me a confirmation link"
          )}
        </button>
      </form>
      <p className="small center">
        Already have an account? <Link href="/sign-in">Sign in</Link>
      </p>
    </div>
  );
}
