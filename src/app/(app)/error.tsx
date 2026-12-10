"use client";

// A page failed. The shell is above this boundary, so navigation stays usable.
import { usePathname } from "next/navigation";
import { AREAS, isWithin, type AreaId } from "@/server/policy/areas";
import { useAreaLabel } from "./_components/shell-context";

export default function PageError({ retry }: { retry: () => void }) {
  const pathname = usePathname();
  const area = (Object.keys(AREAS) as AreaId[]).find((id) =>
    isWithin(pathname, AREAS[id].href),
  );
  // Any area will do when there is none: the label is then not used.
  const label = useAreaLabel(area ?? "home");
  return (
    <>
      <h1>{area ? label : "Open Task"}</h1>
      <div className="alert alert-danger" role="alert">
        <strong>We could not load this page.</strong> Something went wrong on our
        side.
      </div>
      <div className="actions">
        <button className="btn btn-secondary" type="button" onClick={retry}>
          Try again
        </button>
      </div>
    </>
  );
}
