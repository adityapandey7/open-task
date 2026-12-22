"use client";

// A page could not be read: no button that might start a second request.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTransition } from "react";

export default function DataRequestsError() {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <div className="xp dr">
      <p className="xp-crumb">
        <Link href="/settings">&larr; Settings</Link>
      </p>
      <h1>Personal data requests</h1>
      <div className="alert alert-danger xp-alert" role="alert">
        <svg className="aico" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 3 2 20h20L12 3ZM12 10v4M12 17.5v.5" />
        </svg>
        <div>
          <p>
            <strong>We could not load this page.</strong>
          </p>
          <p>Nothing was changed. Check your connection and try again.</p>
          <button
            className="btn btn-secondary btn-small"
            type="button"
            aria-busy={pending || undefined}
            onClick={() => start(() => router.refresh())}
          >
            Try again
          </button>
        </div>
      </div>
    </div>
  );
}
