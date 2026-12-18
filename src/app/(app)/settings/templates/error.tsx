"use client";

// The list cannot load: retry or skip; setup never blocks on this page (E09 S71
// mockup 12).
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTransition } from "react";

export default function TemplatesError() {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <div className="tp">
      <div className="phead">
        <div>
          <h1>Start from a template</h1>
          <p>
            Pick a ready-made setup for your first client, or skip and build
            your own. You can come back from Settings, Templates.
          </p>
        </div>
      </div>
      <div className="alert alert-danger" role="alert">
        <svg className="aico" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 3 2 20h20L12 3ZM12 10v4M12 17.5v.5" />
        </svg>
        <div>
          <p>
            <strong>We could not load the templates.</strong>
          </p>
          <p>Nothing was changed. Check your connection and try again.</p>
          <div className="tp-acts">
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
      <div className="tp-foot">
        <Link className="btn btn-secondary" href="/home">
          Skip for now
        </Link>
      </div>
    </div>
  );
}
