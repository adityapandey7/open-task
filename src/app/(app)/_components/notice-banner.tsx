import type { Notice } from "../people/notice";

/** What happened, above what changed. */
export function NoticeBanner({ notice }: { notice: Notice | null }) {
  if (!notice) return null;
  return (
    <div
      className={`alert alert-${notice.tone}`}
      role={notice.tone === "danger" ? "alert" : "status"}
    >
      <strong>{notice.title}</strong>
      {notice.text && ` ${notice.text}`}
    </div>
  );
}
