// Small pieces both steps of the import share (E09 S74, S75).

export const ICON = {
  up: "M12 16V5M6 10l6-6 6 6M5 20h14",
  warn: "M12 3 2 20h20L12 3ZM12 10v4M12 17.5v.5",
  check: "m5 12 5 5 9-10",
  info: "M12 11v5M12 8h.01M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0",
  lock: "M5 11h14v9H5zM8 11V8a4 4 0 0 1 8 0v3",
  arrow: "M5 12h14M13 6l6 6-6 6",
  down: "M12 4v11M6 10l6 6 6-6M5 20h14",
} as const;

export function Icon({
  path,
  className = "aico",
}: {
  path: string;
  className?: string;
}) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true">
      <path d={path} />
    </svg>
  );
}

/** Errors use the shared pattern: warning icon, red text, the reason under it. */
export function Alert({
  tone,
  icon,
  role = "alert",
  children,
}: {
  tone: "danger" | "warning" | "info";
  icon: string;
  role?: "alert" | "status";
  children: React.ReactNode;
}) {
  return (
    <div className={`alert alert-${tone} imp-alert`} role={role}>
      <Icon path={icon} />
      <div>{children}</div>
    </div>
  );
}
