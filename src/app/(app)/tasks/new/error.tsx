"use client";

import { NewTaskHeader } from "./header";

export default function NewTaskError({ retry }: { retry: () => void }) {
  return (
    <>
      <NewTaskHeader />
      <div className="alert alert-danger" role="alert">
        <strong>We could not load the form.</strong> Something went wrong on our
        side.
      </div>
      <div className="actions">
        <button className="btn btn-secondary" type="button" onClick={retry}>
          Try again
        </button>
      </div>
    </>
  );
}
