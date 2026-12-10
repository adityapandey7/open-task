"use client";

import { useRouter } from "next/navigation";
import { startTransition } from "react";
import { SkeletonRows } from "../../_components/states";

const INTRO = (client: string) =>
  `People at ${client} who sign in to see the work you share with them.`;

export function ClientUsersLoading({ client }: { client: string }) {
  return (
    <>
      <section className="clist">
        <div className="shead">
          <div>
            <h2>Client users</h2>
            <p>{INTRO(client)}</p>
          </div>
        </div>
        <SkeletonRows />
      </section>
      <p role="status">Loading client users...</p>
    </>
  );
}

export function ClientUsersFailed({ client }: { client: string }) {
  const router = useRouter();
  return (
    <section className="clist">
      <div className="shead">
        <div>
          <h2>Client users</h2>
          <p>{INTRO(client)}</p>
        </div>
      </div>
      <div className="alert alert-danger" role="alert">
        <strong>We could not load the client users.</strong> Please try again.
      </div>
      <div className="actions">
        <button
          className="btn btn-secondary"
          type="button"
          onClick={() => startTransition(() => router.refresh())}
        >
          Try again
        </button>
      </div>
    </section>
  );
}
