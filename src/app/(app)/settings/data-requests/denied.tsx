import Link from "next/link";
import { requireViewer } from "@/server/auth/viewer";
import { ROLE_LABELS } from "@/server/policy/areas";

/** Anyone who is not an Admin (mockup 14): why, and whom to ask. */
export async function DataRequestsDenied() {
  const { actor, workspaceName } = await requireViewer();
  return (
    <div className="xp dr">
      <section className="xp-denied" aria-labelledby="dr-denied-h">
        <h1 id="dr-denied-h">Only Admins can handle personal data requests</h1>
        <p>
          Your role is {ROLE_LABELS[actor.role]}. Ask an Admin of {workspaceName}{" "}
          to fulfil access and erasure requests.
        </p>
        <Link className="btn btn-primary" href="/home">
          Back to My Work
        </Link>
      </section>
    </div>
  );
}
