// Small pieces shared by the Personal data requests pages (E11 S93). Styled by
// the "xp" classes of the Export page (same family) and the "dr" ones.
import type { ReactNode } from "react";

export const PATHS = {
  info: "M12 11v5M12 8h.01M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0",
  warn: "M12 3 2 20h20L12 3ZM12 10v4M12 17.5v.5",
  check: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M8 12l3 3 5-6",
  down: "M12 3v12m0 0-4-4m4 4 4-4M4 20h16",
} as const;

export function Icon({ path }: { path: string }) {
  return (
    <svg className="xp-ic" viewBox="0 0 24 24" aria-hidden="true">
      <path d={path} />
    </svg>
  );
}

export function Alert({
  tone,
  icon,
  role,
  id,
  children,
}: {
  tone: "danger" | "warning" | "info" | "ok";
  icon: string;
  role: "alert" | "status" | "note";
  id?: string;
  children: ReactNode;
}) {
  return (
    <div id={id} className={`alert xp-alert xp-alert-${tone}`} role={role}>
      <Icon path={icon} />
      <div>{children}</div>
    </div>
  );
}

export function Spinner() {
  return <span className="xp-spin" aria-hidden="true" />;
}
