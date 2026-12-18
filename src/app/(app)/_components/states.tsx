// What the page area shows besides its own content (S10 mockup).
import Link from "next/link";
import { Brand } from "../../_components/ui";
import { Glyph } from "./app-shell";

const Skeleton = ({ width, height }: { width: string; height?: number }) => (
  <span className="skel" style={{ width, height }} />
);

/** Before the session is read: no role is known, so no navigation is guessed. */
export function ShellSkeleton() {
  return (
    <div className="shell">
      <header className="appbar shellbar">
        <button
          className="menubtn"
          type="button"
          aria-label="Open menu"
          aria-expanded={false}
          disabled
        >
          <Glyph name="menu" />
        </button>
        <Brand />
        <span className="wsname">
          <Skeleton width="120px" />
        </span>
        <div className="account">
          <div className="who">
            <Skeleton width="130px" />
            <Skeleton width="160px" />
          </div>
        </div>
      </header>
      <div className="shellbody">
        <div className="sidenav" aria-hidden="true">
          <div className="skel row" />
          <div className="skel row" />
          <div className="skel row" />
        </div>
        <main className="main">
          <Skeleton width="160px" height={24} />
          <Skeleton width="280px" />
          <p className="sr" role="status">
            Loading...
          </p>
        </main>
      </div>
    </div>
  );
}

export function PageLoading({ title }: { title: string }) {
  return (
    <>
      <h1>{title}</h1>
      <p role="status">Loading...</p>
      <div className="empty" aria-hidden="true">
        <Skeleton width="70%" />
        <Skeleton width="90%" />
        <Skeleton width="55%" />
      </div>
    </>
  );
}

/** An area whose own story has not been built yet. */
export function EmptyArea({ title, text }: { title: string; text: string }) {
  return (
    <>
      <h1>{title}</h1>
      <div className="empty">
        <h2>Nothing here yet</h2>
        <p>{text}</p>
      </div>
    </>
  );
}

function BackHome({
  title,
  text,
  href = "/home",
  label = "Home",
}: {
  title: string;
  text?: string;
  href?: string;
  label?: string;
}) {
  return (
    <>
      <h1>{title}</h1>
      {text && <p>{text}</p>}
      <div className="actions">
        <Link className="btn btn-primary" href={href}>
          Go to {label}
        </Link>
      </div>
    </>
  );
}

/** A record that does not exist, or is not the viewer's to see (S12, S13). */
export const RecordNotFound = ({
  href,
  label,
}: {
  href: string;
  label: string;
}) => (
  <BackHome
    title="Page not found"
    text="Check the address, or go back."
    href={href}
    label={label}
  />
);

/** Placeholder rows for a list that is on its way. */
export const SkeletonRows = ({ rows = 3 }: { rows?: number }) => (
  <ul className="rows" aria-hidden="true">
    {Array.from({ length: rows }, (_, row) => (
      <li className="row" key={row}>
        <Skeleton width="60%" />
        <Skeleton width="70%" />
        <Skeleton width="50%" />
      </li>
    ))}
  </ul>
);

const DENIED_TITLE = "You do not have access to this page";

export const Denied = () => (
  <BackHome
    title={DENIED_TITLE}
    text="Your role does not include it. If you think it should, ask your workspace Admin."
  />
);

/** The role went while the page was open, and an action was refused (S11). */
export const PermissionLost = ({
  what = "manage people",
}: {
  /** "manage people": what the person may no longer do. */
  what?: string;
}) => (
  <>
    <div className="alert alert-danger" role="alert">
      <strong>Nothing changed.</strong> You no longer have permission to {what}.
    </div>
    <BackHome title={DENIED_TITLE} />
  </>
);

export const PageNotFound = () => (
  <BackHome title="Page not found" text="Check the address, or go back to Home." />
);
