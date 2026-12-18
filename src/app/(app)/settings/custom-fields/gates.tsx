// The pages that stand in for the list when it cannot be drawn (E08 S68
// mockups 1, 2, 3 and 4). Server components, no hooks.
import Link from "next/link";
import { requireViewer } from "@/server/auth/viewer";
import { readAdvancedMode } from "@/server/work/workspace-mode";
import { Crumbs, Ico } from "./parts";

function Head({ children }: { children?: React.ReactNode }) {
  return (
    <>
      <Crumbs />
      <div className="phead cf-phead">
        <div>
          <h1>Custom fields</h1>
          {children}
        </div>
      </div>
    </>
  );
}

/** Admin in Simple mode (mockup 1): why, and the way to Advanced mode. */
export function SimpleGate({
  workspaceName,
  kept,
}: {
  workspaceName: string;
  kept: number;
}) {
  return (
    <div className="cf">
      <Head />
      <section className="cf-gate" aria-labelledby="cf-gate-h">
        <Ico name="lock" />
        <h2 id="cf-gate-h">Custom fields are part of Advanced mode</h2>
        <p>
          {workspaceName} is in Simple mode, so tasks only have the standard
          details. Switch on Advanced mode to define your own fields, such as a
          PO number or a campaign type.
        </p>
        {kept > 0 && (
          <p>
            Your {kept} existing {kept === 1 ? "field" : "fields"} and their
            values are kept. They come back when Advanced mode is on.
          </p>
        )}
        <Link className="btn btn-primary" href="/settings/mode">
          Switch on Advanced mode
        </Link>
      </section>
    </div>
  );
}

/**
 * Anyone who is not an Admin (mockups 1 and 2). It reads the mode itself: in
 * Simple mode the page says custom fields are not switched on, in Advanced
 * mode that they cannot manage them.
 */
export async function FieldsDenied() {
  const { actor } = await requireViewer();
  let advanced = true;
  try {
    advanced = await readAdvancedMode(actor);
  } catch {
    // The denied page still stands; the Advanced wording is the safe one.
  }
  return (
    <div className="cf">
      <Head />
      {advanced ? (
        <section className="cf-gate" role="alert">
          <Ico name="lock" />
          <h2>You cannot manage custom fields</h2>
          <p>
            Only a workspace Admin can define custom fields. You can still fill
            in the fields your Admins set up when you edit a task. To ask for a
            new field, contact your workspace Admin.
          </p>
          <Link className="btn btn-secondary" href="/settings">
            Back to Settings
          </Link>
        </section>
      ) : (
        <section className="cf-gate" aria-labelledby="cf-gate-h">
          <Ico name="lock" />
          <h2 id="cf-gate-h">Custom fields are not switched on</h2>
          <p>
            This workspace is in Simple mode. Only an Admin can switch on
            Advanced mode. Ask your workspace Admin.
          </p>
          <Link className="btn btn-secondary" href="/settings">
            Back to Settings
          </Link>
        </section>
      )}
    </div>
  );
}

/** Mockup 3: the heading and a disabled New field at once, then skeleton rows. */
export function FieldsLoading() {
  return (
    <div className="cf" aria-busy="true">
      <Crumbs />
      <div className="phead cf-phead">
        <div>
          <h1>Custom fields</h1>
          <p>Loading your fields...</p>
        </div>
        <div className="cf-pact">
          <button
            className="btn btn-primary cf-disabled"
            type="button"
            aria-disabled="true"
          >
            <Ico name="plus" />
            New field
          </button>
        </div>
      </div>
      <div className="cf-list cf-skels" aria-hidden="true">
        {[0, 1, 2, 3].map((n) => (
          <span className="cf-skel" key={n} />
        ))}
      </div>
      <p className="sr" role="status">
        Loading custom fields...
      </p>
    </div>
  );
}

/** A form page (New field, Edit field) while it loads. */
export function FormLoading({ title }: { title: string }) {
  return (
    <div className="cf" aria-busy="true">
      <Crumbs here={title} />
      <div className="phead cf-phead">
        <div>
          <h1>{title}</h1>
        </div>
      </div>
      <div className="cf-card" aria-hidden="true">
        <span className="cf-skel" />
        <span className="cf-skel" />
        <span className="cf-skel" />
      </div>
      <p className="sr" role="status">
        Loading...
      </p>
    </div>
  );
}
