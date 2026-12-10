"use client";

export default function PeopleError({ retry }: { retry: () => void }) {
  return (
    <>
      <h1>People</h1>
      <div className="alert alert-danger" role="alert">
        <strong>We could not load your people.</strong> Please try again.
      </div>
      <div className="actions">
        <button className="btn btn-secondary" type="button" onClick={retry}>
          Try again
        </button>
      </div>
    </>
  );
}
