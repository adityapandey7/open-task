// The small "Email" mark of a task an email created (E10 S82 mockup): an
// envelope and the word, never the icon alone. In a task row, on the task page.
/** The mark of a change made from a WhatsApp message: the icon and the word, not colour alone. */
export function WhatsAppMark({ label = "WhatsApp" }: { label?: string }) {
  return (
    <span className="emailmark">
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M12 3a9 9 0 00-7.7 13.6L3 21l4.5-1.2A9 9 0 1012 3z" />
        <path d="M9 8.5c0 3.5 3 6.5 6.5 6.5l1-1.5-2-1-1 .8c-1-.4-2-1.4-2.4-2.4l.8-1-1-2z" />
      </svg>
      {label}
    </span>
  );
}

export function EmailMark({ label = "Email" }: { label?: string }) {
  return (
    <span className="emailmark">
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <rect x="3" y="5" width="18" height="14" rx="2" />
        <path d="M3 7l9 6 9-6" />
      </svg>
      {label}
    </span>
  );
}
