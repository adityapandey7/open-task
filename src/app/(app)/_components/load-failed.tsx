"use client";

export function LoadFailed({
  title,
  what,
  retry,
}: {
  title: string;
  /** "your clients" */
  what: string;
  retry: () => void;
}) {
  return (
    <>
      <h1>{title}</h1>
      <div className="alert alert-danger" role="alert">
        <strong>We could not load {what}.</strong> Something went wrong on our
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
