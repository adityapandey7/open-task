import type { Metadata } from "next";
import Link from "next/link";
import { AreaPage } from "../_components/area-page";

export const metadata: Metadata = {
  title: "Settings - Open Task",
};

export default function SettingsPage() {
  return (
    <AreaPage area="settings">
      {() => (
        <>
          <h1>Settings</h1>
          <ul className="rows">
            <li className="row">
              <Link href="/settings/statuses">Task statuses</Link>
              <span className="meta">
                Names, categories and order of task statuses.
              </span>
            </li>
          </ul>
        </>
      )}
    </AreaPage>
  );
}
