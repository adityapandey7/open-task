"use client";

// The bell's unread count, shared by the bell and by the pages that change it
// (E07 S58). The shell's layout does not run again on client-side navigation, so
// the count is asked for again after each move and when the tab is used again.
import { usePathname } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { loadUnread } from "./actions";

interface Unread {
  /** Null until known, and when it could not be loaded: the bell shows no badge. */
  unread: number | null;
  setUnread: (count: number | null) => void;
  /** Asks the server again. Never throws. */
  refresh: () => Promise<void>;
}

const UnreadContext = createContext<Unread | null>(null);

export function UnreadProvider({
  identity,
  initial,
  children,
}: {
  identity: string;
  initial: number | null;
  children: ReactNode;
}) {
  const [unread, setUnread] = useState<number | null>(initial);
  const pathname = usePathname();
  // Only the newest answer counts: an older one may arrive later.
  const latest = useRef(0);

  const refresh = useCallback(async () => {
    const mine = ++latest.current;
    let next: number | null = null;
    try {
      const answer = await loadUnread(identity);
      if (answer.status === "ok") next = answer.unread;
    } catch {
      // Not loaded: no badge, no error. The panel says so when it is opened.
    }
    if (mine === latest.current) setUnread(next);
  }, [identity]);

  // After every move to another page (not for the page the shell came with).
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    void refresh();
  }, [pathname, refresh]);

  useEffect(() => {
    const again = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", again);
    window.addEventListener("focus", again);
    return () => {
      document.removeEventListener("visibilitychange", again);
      window.removeEventListener("focus", again);
    };
  }, [refresh]);

  const value = useMemo(
    () => ({
      unread,
      setUnread: (count: number | null) => {
        latest.current++;
        setUnread(count);
      },
      refresh,
    }),
    [unread, refresh],
  );
  return <UnreadContext value={value}>{children}</UnreadContext>;
}

export function useUnread(): Unread {
  const value = useContext(UnreadContext);
  if (!value) throw new Error("useUnread needs the shell's UnreadProvider.");
  return value;
}
