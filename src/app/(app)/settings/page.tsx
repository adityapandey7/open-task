import type { Metadata } from "next";
import Link from "next/link";
import { logFailure } from "@/server/log";
import { canOpen } from "@/server/policy/areas";
import { can } from "@/server/policy/permissions";
import { readAdvancedMode } from "@/server/work/workspace-mode";
import type { Viewer } from "@/server/auth/viewer";
import { AreaPage } from "../_components/area-page";

export const metadata: Metadata = {
  title: "Settings - Open Task",
};

export default function SettingsPage() {
  return (
    <AreaPage area="settings">
      {(viewer) => (
        <>
          <h1>Settings</h1>
          <ul className="rows">
            <li className="row">
              <Link href="/settings/statuses">Task statuses</Link>
              <span className="meta">
                Names, categories and order of task statuses.
              </span>
            </li>
            <ModeRow viewer={viewer} />
            {/* Templates (E09 S71): Admin only, like the rest of Settings. */}
            {can(viewer.actor, "template.apply") && (
              <li className="row">
                <span className="wm-rowl">
                  <Link href="/settings/templates">Templates</Link>
                  <span className="badge warn">New</span>
                </span>
                <span className="meta">
                  Start from a ready-made setup. Only adds what is missing.
                </span>
              </li>
            )}
            {/* Email capture (E10 S80): Admin only. */}
            {can(viewer.actor, "capture.manage") && (
              <li className="row">
                <Link href="/settings/email-capture">Email capture</Link>
                <span className="meta">
                  Forwarding addresses and the senders whose mail becomes tasks.
                </span>
              </li>
            )}
            {/* Import (E09 S74): Admin and Manager; a Manager has no Settings, so the sidebar also lists it. */}
            {canOpen(viewer.actor.role, "import") && (
              <li className="row">
                <Link href="/settings/import">Import tasks</Link>
                <span className="meta">
                  Bring in tasks from a CSV or Excel file.
                </span>
              </li>
            )}
          </ul>
        </>
      )}
    </AreaPage>
  );
}

/** "Workspace mode" with a Simple or Advanced badge (E08 S67). */
async function ModeRow({ viewer: { actor } }: { viewer: Viewer }) {
  // The row still opens the page if the mode cannot be read; only the badge goes.
  let advanced: boolean | null = null;
  try {
    advanced = await readAdvancedMode(actor);
  } catch (error) {
    logFailure("workspace-mode-badge-failed", error);
  }
  return (
    <>
      <li className="row">
        <span className="wm-rowl">
          <Link href="/settings/mode">Workspace mode</Link>
          {advanced !== null && (
            <span className={advanced ? "badge" : "badge simple"}>
              {advanced ? "Advanced" : "Simple"}
            </span>
          )}
        </span>
        <span className="meta">
          {advanced
            ? "Switch between Simple and Advanced."
            : "Keep things simple, or turn on Advanced for custom fields."}
        </span>
      </li>
      {/* Custom fields (E08 S68): only in Advanced mode, and only an Admin is here. */}
      {advanced === true && can(actor, "customfield.manage") && (
        <li className="row">
          <Link href="/settings/custom-fields">Custom fields</Link>
          <span className="meta">
            Define your own text, number, date and dropdown fields for tasks.
          </span>
        </li>
      )}
    </>
  );
}
