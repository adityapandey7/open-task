"use client";

import { useRouter } from "next/navigation";
import { startTransition } from "react";
import { SkeletonRows } from "../../_components/states";

export function ProjectsLoading() {
  return (
    <>
      <section className="section">
        <div className="sechead">
          <h2>Projects</h2>
        </div>
        <SkeletonRows />
      </section>
      <p role="status">Loading projects...</p>
    </>
  );
}

export function ProjectsFailed() {
  const router = useRouter();
  return (
    <section className="section">
      <div className="sechead">
        <h2>Projects</h2>
      </div>
      <div className="alert alert-danger" role="alert">
        <strong>We could not load the projects.</strong> Something went wrong on
        our side.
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
