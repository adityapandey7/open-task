"use client";

import { useState, type FormEvent } from "react";

/**
 * For a form that posts to /sign-out. Before the page is interactive the form
 * posts by itself. `then` is where to go afterwards: a fixed address of ours.
 */
export function useSignOut(then?: () => string) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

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
        // A full load on purpose: client-side navigation would keep the
        // signed-in screen in the page. Still busy until it is replaced.
        window.location.assign(then?.() ?? "/sign-in?notice=signed-out");
        return;
      }
    } catch {
      // No answer at all: the same message as a refusal.
    }
    setBusy(false);
    setFailed(true);
  }

  return { busy, failed, signOut };
}

export function SignOutFailed() {
  return (
    <div className="alert alert-danger" role="alert">
      <strong>We could not sign you out.</strong> You are still signed in. Please
      try again.
    </div>
  );
}
