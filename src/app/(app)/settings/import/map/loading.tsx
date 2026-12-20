import { ImportHeading, ImportSteps } from "../loading-import";

/** Mockup 2: the steps and heading at once, placeholders while the file loads. */
export default function MapLoading() {
  return (
    <div className="imp" aria-busy="true">
      <ImportSteps current={2} />
      <ImportHeading
        lead
        title="Map columns and preview"
        text="Match each column of your file to a task field. Step 2 of 3."
      />
      <div aria-hidden="true">
        <span className="imp-skel lg" />
        <span className="imp-skel lg" />
        <span className="imp-skel lg" />
      </div>
      <p className="sr" role="status">
        Reading the columns...
      </p>
    </div>
  );
}
