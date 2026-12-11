// The My Work / Dashboard toggle (S47): a pair of links, in the same place in
// both page headers. Only for a role that may open the dashboard.
import Link from "next/link";
import { AREAS } from "@/server/policy/areas";

export function ViewToggle({ current }: { current: "home" | "dashboard" }) {
  return (
    <nav className="seg" aria-label="Switch between My Work and Dashboard">
      {(["home", "dashboard"] as const).map((area) => (
        <Link
          key={area}
          href={AREAS[area].href}
          aria-current={current === area ? "page" : undefined}
        >
          {AREAS[area].label}
        </Link>
      ))}
    </nav>
  );
}
