"use client";

// The step cannot load (S75 mockup 3): try again, or start over at step 1.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { Alert, ICON } from "../import-ui";
import { ImportHeading, ImportSteps } from "../loading-import";

export default function MapError() {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <div className="imp">
      <ImportSteps current={2} />
      <ImportHeading
        lead
        title="Map columns and preview"
        text="Match each column of your file to a task field. Step 2 of 3."
      />
      <Alert tone="danger" icon={ICON.warn}>
        <p>
          <strong>We could not load your file.</strong>
        </p>
        <p>Nothing was imported. Try again, or upload the file again.</p>
        <div className="imp-acts">
          <button
            className="btn btn-primary btn-small"
            type="button"
            aria-busy={pending || undefined}
            onClick={() => start(() => router.refresh())}
          >
            Try again
          </button>
          <Link className="btn btn-secondary btn-small" href="/settings/import">
            Start over
          </Link>
        </div>
      </Alert>
    </div>
  );
}
