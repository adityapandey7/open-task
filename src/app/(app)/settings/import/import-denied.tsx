import Link from "next/link";
import { requireViewer } from "@/server/auth/viewer";
import { getImportGate } from "@/server/work/imports";
import { ImportHeading } from "./loading-import";

/** Anyone who may not import (S74 mockup 1, S75 mockup 1): why, and whom to ask. */
export async function ImportDenied() {
  const { actor } = await requireViewer();
  const gate = await getImportGate(actor);
  const people =
    gate?.status === "denied"
      ? [
          gate.admin ? `${gate.admin} (Admin)` : null,
          gate.manager ? `${gate.manager} (Manager)` : null,
        ].filter((name): name is string => name !== null)
      : [];
  return (
    <div className="imp">
      <ImportHeading />
      <section className="imp-gate" role="region" aria-labelledby="imp-gate-h">
        <svg className="aico" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M5 11h14v9H5zM8 11V8a4 4 0 0 1 8 0v3" />
        </svg>
        <h2 id="imp-gate-h">You cannot import tasks</h2>
        <p>
          Importing is limited to Admins and Managers.{" "}
          {people.length > 0
            ? `Ask ${people.join(" or ")} to import the file, or add tasks one at a time.`
            : "Ask an Admin to import the file, or add tasks one at a time."}
        </p>
        <Link className="btn btn-secondary" href="/home">
          Back to My Work
        </Link>
      </section>
    </div>
  );
}
