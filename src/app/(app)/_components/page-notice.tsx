"use client";

// A line at the top of a page that says what a one-tap change did. It lives
// above the parts that change, so it outlasts a refresh that removes them.
import {
  createContext,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";

export interface PageNoticeContent {
  tone: "info" | "warning" | "danger";
  title: string;
  text?: string;
}

type SetNotice = (notice: PageNoticeContent | null) => void;

const Notice = createContext<{
  notice: PageNoticeContent | null;
  set: SetNotice;
}>({ notice: null, set: () => {} });

export const usePageNotice = () => useContext(Notice).set;

export function PageNoticeProvider({ children }: { children: ReactNode }) {
  const [notice, set] = useState<PageNoticeContent | null>(null);
  const value = useMemo(() => ({ notice, set }), [notice]);
  return <Notice value={value}>{children}</Notice>;
}

/**
 * The polite live region is always there, so that a change is announced. It is
 * not a role=status element itself: a page of many that say "Loading" and the
 * like would then have one more empty status to tell apart.
 */
export function PageNotice() {
  const { notice } = useContext(Notice);
  return (
    <div className="page-notice" data-testid="page-notice" aria-live="polite">
      {notice && (
        <div
          className={`alert alert-${notice.tone}`}
          role={notice.tone === "danger" ? "alert" : undefined}
        >
          <strong>{notice.title}</strong>
          {notice.text && ` ${notice.text}`}
        </div>
      )}
    </div>
  );
}
