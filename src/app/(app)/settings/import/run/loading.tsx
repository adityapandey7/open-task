import { ImportHeading, ImportSteps } from "../loading-import";

/** Mockup 2: the steps and heading at once, placeholders while the confirmation loads. */
export default function RunLoading() {
  return (
    <div className="imp" aria-busy="true">
      <ImportSteps current={3} />
      <ImportHeading lead title="Run import" text="Step 3 of 3." />
      <div aria-hidden="true">
        <span className="imp-skel lg" />
        <span className="imp-skel lg" />
      </div>
      <p className="sr" role="status">
        Loading the import...
      </p>
    </div>
  );
}
