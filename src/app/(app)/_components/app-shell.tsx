"use client";

// Header, navigation and the mobile menu around a signed-in page.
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
import {
  isWithin,
  STAFF_PROFILE,
  type AreaId,
  type NavItem,
} from "@/server/policy/areas";
import { useSignedInDocument } from "../../_components/signed-in-document";
import { Brand } from "../../_components/ui";
import { SignOutFailed, useSignOut } from "../../_components/use-sign-out";
import { NotificationBell } from "./notifications/bell";
import { UnreadProvider } from "./notifications/unread-context";
import { QuickAdd } from "./quick-add";
import { ShellContext } from "./shell-context";

// The same breakpoint as globals.css.
const WIDE = "(min-width: 761px)";

const ICONS: Record<AreaId | "menu" | "close" | "user", string> = {
  user: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0",
  home: "M3 11l9-8 9 8M5 10v10h14V10",
  dashboard: "M4 4h7v7H4zM13 4h7v4h-7zM13 11h7v9h-7zM4 14h7v6H4z",
  tasks: "M9 6h12M9 12h12M9 18h12M3 6l1 1 2-2M3 12l1 1 2-2M3 18l1 1 2-2",
  recurring:
    "M17 2l4 4-4 4M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4M21 13v2a3 3 0 0 1-3 3H3",
  projects:
    "M3 6a2 2 0 0 1 2-2h4l2 3h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z",
  clients:
    "M4 21V5a2 2 0 0 1 2-2h8v18M14 9h4a2 2 0 0 1 2 2v10M3 21h18M8 7h2M8 11h2M8 15h2",
  people:
    "M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21a7 7 0 0 1 14 0M17 3.5a4 4 0 0 1 0 7.5M18 14.5a7 7 0 0 1 4 6.5",
  import: "M12 4v11M7 10l5 5 5-5M5 20h14",
  settings: "M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0M16 4v4M10 10v4M18 16v4",
  menu: "M4 6h16M4 12h16M4 18h16",
  close: "M6 6l12 12M18 6L6 18",
};

export function Glyph({ name }: { name: keyof typeof ICONS }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={ICONS[name]} />
    </svg>
  );
}

function NavList({
  items,
  onChoose,
}: {
  items: NavItem[];
  onChoose?: () => void;
}) {
  const pathname = usePathname();
  // Only the deepest match is current: Import lives inside /settings.
  const current = items
    .filter((item) => isWithin(pathname, item.href))
    .sort((a, b) => b.href.length - a.href.length)[0];
  return (
    <ul className="navlist">
      {items.map((item) => (
        <li key={item.id}>
          <Link
            className="navlink"
            href={item.href}
            aria-current={item === current ? "page" : undefined}
            onClick={onChoose}
          >
            <Glyph name={item.id} />
            <span>{item.label}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** "My profile": beside the account in the header, and in the menu on phones. */
function ProfileLink({
  className,
  icon,
  onChoose,
}: {
  className?: string;
  icon?: boolean;
  onChoose?: () => void;
}) {
  const pathname = usePathname();
  return (
    <Link
      className={className}
      href={STAFF_PROFILE.href}
      aria-current={isWithin(pathname, STAFF_PROFILE.href) ? "page" : undefined}
      onClick={onChoose}
    >
      {icon && <Glyph name="user" />}
      <span>{STAFF_PROFILE.label}</span>
    </Link>
  );
}

function SignOutForm({
  busy,
  onSubmit,
}: {
  busy: boolean;
  onSubmit: (event: FormEvent) => void;
}) {
  return (
    <form method="post" action="/sign-out" onSubmit={onSubmit}>
      <button
        className="btn btn-secondary"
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

export function AppShell({
  identity,
  workspaceName,
  name,
  email,
  role,
  items,
  quickAdd,
  unread,
  notice,
  children,
}: {
  identity: string;
  workspaceName: string;
  name: string | null;
  email: string;
  role: string;
  items: NavItem[];
  /** Admin, Manager and Member only. */
  quickAdd: boolean;
  /** The bell's count when the page was drawn; null if it could not be read. */
  unread: number | null;
  /** Between the header and every page. */
  notice?: ReactNode;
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

  // A failed sign-out is reported on the page, behind the menu. Only when it
  // fails: the menu must still open afterwards, to try again.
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
      {name && <strong>{name}</strong>}
      <span>{email}</span>
    </>
  );

  return (
    <UnreadProvider identity={identity} initial={unread}>
    <div className="shell">
      <a className="skiplink" href="#content">
        Skip to content
      </a>
      <header className="appbar shellbar">
        <button
          className="menubtn"
          type="button"
          aria-label="Open menu"
          aria-expanded={menuOpen}
          disabled={!hydrated}
          onClick={() => setMenuOpen(true)}
        >
          <Glyph name="menu" />
        </button>
        <Brand />
        <span className="wsname">{workspaceName}</span>
        <NotificationBell identity={identity} />
        <div className="account">
          <ProfileLink className="alink" />
          <div className="who">{who}</div>
          <SignOutForm busy={busy} onSubmit={signOut} />
        </div>
      </header>
      {notice}
      <div className="shellbody">
        <nav className="sidenav" aria-label="Main">
          <NavList items={items} />
          <p className="rolechip">
            Your role: <strong>{role}</strong>
          </p>
        </nav>
        <main className="main" id="content" tabIndex={-1}>
          {failed && <SignOutFailed />}
          {quickAdd && <QuickAdd identity={identity} />}
          <ShellContext value={{ identity, workspaceName, items }}>
            {children}
          </ShellContext>
        </main>
      </div>
      {menuOpen && (
        <dialog
          className="drawer"
          aria-label="Menu"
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
              <span className="wsname">{workspaceName}</span>
              <button
                className="menubtn show"
                type="button"
                aria-label="Close menu"
                onClick={closeMenu}
              >
                <Glyph name="close" />
              </button>
            </div>
            <nav aria-label="Main">
              <NavList items={items} onChoose={closeMenu} />
            </nav>
            <ul className="dmore">
              <li>
                <ProfileLink icon onChoose={closeMenu} />
              </li>
            </ul>
            <div className="draweraccount">
              <div className="who">
                {who}
                <span>Role: {role}</span>
              </div>
              <SignOutForm busy={busy} onSubmit={signOut} />
            </div>
          </div>
        </dialog>
      )}
    </div>
    </UnreadProvider>
  );
}
