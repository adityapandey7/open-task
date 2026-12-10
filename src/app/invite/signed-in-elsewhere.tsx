"use client";

import Link from "next/link";
import { Icon } from "../_components/ui";
import { SignOutFailed, useSignOut } from "../_components/use-sign-out";

// The same invitation again, now signed out.
const here = () => window.location.pathname + window.location.search;

export function SignedInElsewhere({
  invited,
  current,
}: {
  invited: string;
  current: string;
}) {
  const { busy, failed, signOut } = useSignOut(here);
  return (
    <div className="card">
      {failed && <SignOutFailed />}
      <Icon name="enter" warn />
      <h1>You are signed in as someone else</h1>
      <p>
        This invitation is for <strong>{invited}</strong>. You are signed in as{" "}
        <strong>{current}</strong>.
      </p>
      <form method="post" action="/sign-out" onSubmit={signOut}>
        <button
          className="btn btn-primary btn-block"
          type="submit"
          disabled={busy}
        >
          {busy ? "Signing out..." : "Sign out and continue"}
        </button>
      </form>
      <Link className="btn btn-secondary btn-block" href="/home">
        Stay signed in
      </Link>
    </div>
  );
}
