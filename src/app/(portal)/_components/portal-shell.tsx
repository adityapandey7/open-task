"use client";

// Header, navigation and the mobile menu around a client portal page (S33
// mockup). Nothing of the team's is in it.
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
  type ReactNode,
} from "react";
import { countLabel } from "@/lib/portal-approvals";
import {
  isWithin,
  PORTAL_AREAS,
  PORTAL_PROFILE,
  PORTAL_TEAM,
} from "@/server/policy/areas";
import { useSignedInDocument } from "../../_components/signed-in-document";
import { SignOutFailed, useSignOut } from "../../_components/use-sign-out";
import { PortalNamesProvider } from "./portal-headings";

// The same breakpoint as globals.css.
const WIDE = "(min-width: 761px)";

const MENU = "M4 6h16M4 12h16M4 18h16";
const CLOSE = "M6 6l12 12M18 6L6 18";

function Glyph({ path }: { path: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d={path} />
    </svg>
  );
}

// Home is only /portal itself: every other address is inside it. A task is
// reached through Projects.
const isCurrent = (pathname: string, href: string) =>
  href === "/portal"
    ? pathname === href
    : isWithin(pathname, href) ||
      (href === "/portal/projects" && isWithin(pathname, "/portal/tasks"));

function Links({
  waiting,
  onChoose,
}: {
  /** Requests waiting for the viewer's company. */
  waiting: number;
  onChoose?: () => void;
}) {
  const pathname = usePathname();
  return (
    <ul>
      {PORTAL_AREAS.map(({ id, href, label }) => (
        <li key={id}>
          <Link
            href={href}
            aria-current={isCurrent(pathname, href) ? "page" : undefined}
            onClick={onChoose}
          >
            {label}
            {id === "approvals" && waiting > 0 && (
              <span className="navcount" aria-label={`${waiting} waiting`}>
                {countLabel(waiting)}
              </span>
            )}
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** "Your team": a link of its own, not one of the four navigation tabs. */
function TeamLink({
  className,
  onChoose,
}: {
  className?: string;
  onChoose?: () => void;
}) {
  const pathname = usePathname();
  return (
    <Link
      className={className}
      href={PORTAL_TEAM.href}
      aria-current={isWithin(pathname, PORTAL_TEAM.href) ? "page" : undefined}
      onClick={onChoose}
    >
      {PORTAL_TEAM.label}
    </Link>
  );
}

/** "My profile" (S40): for every client user, beside "Your team". */
function ProfileLink({
  className,
  onChoose,
}: {
  className?: string;
  onChoose?: () => void;
}) {
  const pathname = usePathname();
  return (
    <Link
      className={className}
      href={PORTAL_PROFILE.href}
      aria-current={isWithin(pathname, PORTAL_PROFILE.href) ? "page" : undefined}
      onClick={onChoose}
    >
      {PORTAL_PROFILE.label}
    </Link>
  );
}

function SignOutForm({
  busy,
  onSubmit,
  className,
}: {
  busy: boolean;
  onSubmit: (event: FormEvent) => void;
  className: string;
}) {
  return (
    <form method="post" action="/sign-out" onSubmit={onSubmit}>
      <button
        className={className}
        type="submit"
        aria-busy={busy || undefined}
        aria-disabled={busy || undefined}
      >
        {busy ? "Signing out..." : "Sign out"}
      </button>
    </form>
  );
}

// False in the server's HTML, true once the buttons actually work.
const useHydrated = () =>
  useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );

export function PortalShell({
  workspaceName,
  companyName,
  name,
  showTeam,
  waiting,
  children,
}: {
  workspaceName: string;
  companyName: string;
  name: string | null;
  /** How many approval requests wait for the viewer's company. */
  waiting: number;
  /** Whether the viewer may invite colleagues, so "Your team" is theirs to see. */
  showTeam: boolean;
  children: ReactNode;
}) {
  const { busy, failed, signOut } = useSignOut();
  const [menuOpen, setMenuOpen] = useState(false);
  const menu = useRef<HTMLDialogElement>(null);
  const hydrated = useHydrated();
  const pathname = usePathname();
  useSignedInDocument();

  // close() rather than unmounting, so that focus returns to the menu button.
  const closeMenu = () => menu.current?.close();

  // Back and forward change the page underneath an open menu.
  useEffect(closeMenu, [pathname]);

  // A failed sign-out is reported on the page, behind the menu.
  useEffect(() => {
    if (failed) closeMenu();
  }, [failed]);

  useEffect(() => {
    if (!menuOpen) return;
    // A modal menu hidden by a wider screen would leave the page unusable.
    const wide = window.matchMedia(WIDE);
    const onChange = () => wide.matches && closeMenu();
    wide.addEventListener("change", onChange);
    return () => wide.removeEventListener("change", onChange);
  }, [menuOpen]);

  const who = (
    <>
      <strong>{companyName}</strong>
      {name && <span>{name}</span>}
    </>
  );

  return (
    <div className="pshell">
      <a className="skiplink" href="#content">
        Skip to content
      </a>
      <header className="pbar">
        <button
          className="menubtn"
          type="button"
          aria-label="Open menu"
          aria-haspopup="dialog"
          aria-expanded={menuOpen}
          disabled={!hydrated}
          onClick={() => setMenuOpen(true)}
        >
          <Glyph path={MENU} />
        </button>
        <div className="pbrand">
          <span className="pname">{workspaceName}</span>
          <span className="ptag">Client portal</span>
        </div>
        <div className="paccount">
          {showTeam && <TeamLink className="plink" />}
          <ProfileLink className="plink" />
          <div className="who">{who}</div>
          <SignOutForm
            className="btn btn-onbrand btn-small"
            busy={busy}
            onSubmit={signOut}
          />
        </div>
      </header>
      <nav className="pnav" aria-label="Portal">
        <Links waiting={waiting} />
      </nav>
      <main className="pmain" id="content" tabIndex={-1}>
        {failed && <SignOutFailed />}
        <PortalNamesProvider
          workspaceName={workspaceName}
          companyName={companyName}
        >
          {children}
        </PortalNamesProvider>
      </main>
      {menuOpen && (
        <dialog
          className="drawer"
          aria-label="Portal menu"
          ref={(dialog) => {
            menu.current = dialog;
            if (dialog && !dialog.open) dialog.showModal();
          }}
          onClose={() => setMenuOpen(false)}
          // The panel fills the dialog, so only the dimmed area hits it.
          onClick={(event) => {
            if (event.target === event.currentTarget) closeMenu();
          }}
        >
          <div className="drawerpanel">
            <div className="drawerhead">
              <strong>{workspaceName}</strong>
              <button
                className="menubtn show"
                type="button"
                aria-label="Close menu"
                onClick={closeMenu}
              >
                <Glyph path={CLOSE} />
              </button>
            </div>
            <nav className="dnav" aria-label="Portal">
              <Links waiting={waiting} onChoose={closeMenu} />
            </nav>
            <ul className="dmore">
              {showTeam && (
                <li>
                  <TeamLink onChoose={closeMenu} />
                </li>
              )}
              <li>
                <ProfileLink onChoose={closeMenu} />
              </li>
            </ul>
            <div className="draweraccount">
              <div className="who">{who}</div>
              <SignOutForm
                className="btn btn-secondary"
                busy={busy}
                onSubmit={signOut}
              />
            </div>
          </div>
        </dialog>
      )}
    </div>
  );
}
