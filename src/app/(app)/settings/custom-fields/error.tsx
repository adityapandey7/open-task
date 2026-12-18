"use client";

// Nothing is drawn as if the list were empty: an empty list would invite
// duplicates (E08 S68 mockup 4).
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { Crumbs, Ico } from "./parts";

export default function CustomFieldsError() {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <div className="cf">
      <Crumbs />
      <div className="phead cf-phead">
        <div>
          <h1>Custom fields</h1>
        </div>
      </div>
      <div className="alert alert-danger cf-alert" role="alert">
        <Ico name="warn" />
        <div>
          <p>
            <strong>We could not load your custom fields.</strong>
          </p>
          <p>Nothing was changed. Check your connection and try again.</p>
          <div className="cf-acts2">
            <button
              className="btn btn-secondary btn-small"
              type="button"
              aria-busy={pending || undefined}
              onClick={() => start(() => router.refresh())}
            >
              Try again
            </button>
            <Link className="btn btn-secondary btn-small" href="/settings">
              Back to Settings
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
