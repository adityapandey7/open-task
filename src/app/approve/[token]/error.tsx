"use client";

// Mockup state 5: the page could not be loaded (a server or network failure).
// The link was not judged, so this is not "This link does not work", and it
// shows nothing about the request. Trying again repeats the same read, which
// changes nothing.
export default function ApproveError({ retry }: { retry: () => void }) {
  return (
    <div className="lpage">
      <header className="lbar neutral">
        <span className="lname">Approval request</span>
      </header>
      <main className="pmain lmain">
        <div className="alert alert-danger" role="alert">
          <strong>We could not load this request.</strong>
          <p>Check your connection and try again. Nothing has been changed.</p>
          <button
            className="btn btn-secondary btn-small"
            type="button"
            onClick={retry}
          >
            Try again
          </button>
        </div>
      </main>
    </div>
  );
}
