"use client";

// The page could not be read: no button that might plan or cancel anything.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { Alert, PATHS } from "../data-requests/parts";

export default function DeletionError() {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <div className="xp">
      <p className="xp-crumb">
        <Link href="/settings">&larr; Settings</Link>
      </p>
      <h1>Delete workspace</h1>
      <Alert tone="danger" icon={PATHS.warn} role="alert">
        <p>
          <strong>This page could not load.</strong> Nothing was changed. If a deletion
          is planned, its date still stands.
        </p>
        <button
          className="btn btn-secondary btn-small"
          type="button"
          aria-busy={pending || undefined}
          onClick={() => start(() => router.refresh())}
        >
          Try again
        </button>
      </Alert>
    </div>
  );
}
