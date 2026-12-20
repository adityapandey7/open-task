"use client";

// The step cannot load (S76 mockup 3): try again, or go back to mapping.
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useTransition } from "react";
import { Alert, ICON } from "../import-ui";
import { ImportHeading, ImportSteps } from "../loading-import";

export default function RunError() {
  const router = useRouter();
  const batch = useSearchParams().get("batch");
  const [pending, start] = useTransition();
  return (
    <div className="imp">
      <ImportSteps current={3} />
      <ImportHeading lead title="Run import" text="Step 3 of 3." />
      <Alert tone="danger" icon={ICON.warn}>
        <p>
          <strong>We could not load this import.</strong>
        </p>
        <p>Nothing was created.</p>
        <div className="imp-acts">
          <button
            className="btn btn-primary btn-small"
            type="button"
            aria-busy={pending || undefined}
            onClick={() => start(() => router.refresh())}
          >
            Try again
          </button>
          <Link
            className="btn btn-secondary btn-small"
            href={batch ? `/settings/import/map?batch=${encodeURIComponent(batch)}` : "/settings/import"}
          >
            Back to mapping
          </Link>
        </div>
      </Alert>
    </div>
  );
}
