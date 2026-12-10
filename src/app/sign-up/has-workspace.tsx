"use client";

import Link from "next/link";
import { Icon } from "../_components/ui";
import { SignOutFailed, useSignOut } from "../_components/use-sign-out";

/** What someone who is already signed in sees instead of the sign-up form. */
export function HasWorkspace({ email }: { email: string }) {
  const { busy, failed, signOut } = useSignOut();

  return (
    <div className="card">
      {failed && <SignOutFailed />}
      <Icon name="enter" />
      <h1>You already have a workspace</h1>
      <p>
        You are signed in as <strong>{email}</strong>. Each account belongs to
        one workspace.
      </p>
      <Link className="btn btn-primary btn-block" href="/home">
        Go to your workspace
      </Link>
      <form method="post" action="/sign-out" onSubmit={signOut}>
        <button
          className="btn btn-secondary btn-block"
          type="submit"
          aria-busy={busy || undefined}
          aria-disabled={busy || undefined}
        >
          {busy ? "Signing out..." : "Sign out"}
        </button>
      </form>
      <p className="small center">
        To create another workspace, sign out and use a different email address.
      </p>
    </div>
  );
}
