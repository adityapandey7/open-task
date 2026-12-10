// The one page for every link that does not work (S44 mockup states 18 to 20):
// unknown, malformed, expired, revoked, withdrawn, replaced and a deactivated
// recipient alike. Same words, same layout, nothing about any task, project,
// person or company, and nothing that says which of those it was.
export function Unavailable() {
  return (
    <main className="pmain lmain">
      <div className="lnotice">
        <div className="panel">
          <svg
            className="big"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" />
            <path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />
            <path d="M4 4l16 16" />
          </svg>
          <h1>This link does not work</h1>
          <p>
            It may be incorrect, out of date or no longer needed. No decision has
            been made.
          </p>
          <p>
            If you are expecting an approval request, open the most recent
            message from the team and use the link in it, or reply to that
            message and ask for a new one.
          </p>
        </div>
      </div>
    </main>
  );
}
