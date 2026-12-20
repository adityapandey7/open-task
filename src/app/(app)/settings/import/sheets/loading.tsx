import { ImportHeading, ImportSteps } from "../loading-import";

/** Mockup 2: the steps and heading at once, placeholders while the role is checked. */
export default function SheetsLoading() {
  return (
    <div className="imp" aria-busy="true">
      <ImportSteps />
      <ImportHeading title="Import from Google Sheets" />
      <div aria-hidden="true">
        <span className="imp-skel lg" />
        <span className="imp-skel" style={{ width: "50%" }} />
      </div>
      <p className="sr" role="status">
        Loading the Google Sheets import page...
      </p>
    </div>
  );
}
