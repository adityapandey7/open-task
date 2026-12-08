"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import { Brand } from "../_components/ui";

/** The signed-in header with sign out, and the page beneath it. */
export function SignedInScreen({
  name,
  email,
  children,
}: {
  name: string | null;
  email: string;
  children: ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  // Before the page is interactive the form posts by itself.
  async function signOut(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setFailed(false);
    try {
      // Success is the redirect itself; there is no need to follow it here.
      const response = await fetch("/sign-out", {
        method: "POST",
        redirect: "manual",
      });
      if (response.type === "opaqueredirect") {
        // A full load on purpose: client-side navigation would keep this
        // signed-in screen in the page. Still busy until it is replaced.
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination
        window.location.assign("/sign-in?notice=signed-out");
        return;
      }
    } catch {
      // No answer at all: the same message as a refusal.
    }
    setBusy(false);
    setFailed(true);
  }

  return (
    <>
      <header className="appbar">
        <Brand />
        <div className="account">
          <div className="who">
            {name && <strong>{name}</strong>}
            <span>{email}</span>
          </div>
          <form method="post" action="/sign-out" onSubmit={signOut}>
            <button
              className="btn btn-secondary"
              type="submit"
              aria-busy={busy || undefined}
              aria-disabled={busy || undefined}
            >
              {busy ? "Signing out..." : "Sign out"}
            </button>
          </form>
        </div>
      </header>
      <main className="main">
        {failed && (
          <div className="alert alert-danger" role="alert">
            <strong>We could not sign you out.</strong> You are still signed in.
            Please try again.
          </div>
        )}
        {children}
      </main>
    </>
  );
}
