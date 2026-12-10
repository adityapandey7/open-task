"use client";

// A portal page failed. The shell is above this boundary, so navigation stays
// usable.
export default function PortalError({ retry }: { retry: () => void }) {
  return (
    <>
      <h1>Something went wrong</h1>
      <div className="alert alert-danger" role="alert">
        <strong>We could not load this page.</strong> Something went wrong on our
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
