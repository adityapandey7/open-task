/** The three steps of the import: 1 upload (E09 S74), 2 map (S75), 3 run (S76). */
export function ImportSteps({ current = 1 }: { current?: 1 | 2 | 3 }) {
  const steps = ["Upload file", "Map columns and preview", "Run import"];
  return (
    <ol className="imp-steps" aria-label="Import steps">
      {steps.map((name, index) => {
        const n = index + 1;
        const state = n < current ? "done" : n === current ? "cur" : "";
        return (
          <li
            key={name}
            className={state}
            aria-current={n === current ? "step" : undefined}
          >
            <span className="n" aria-hidden="true">
              {n < current ? "\u2713" : n}
            </span>
            {n < current && <span className="sr">Done: </span>}
            {name}
          </li>
        );
      })}
    </ol>
  );
}

/** The page's heading, with or without the line under it. */
export function ImportHeading({
  lead = false,
  title = "Import tasks",
  text = "Bring in work you already track in a spreadsheet. Step 1 of 3.",
}: {
  lead?: boolean;
  title?: string;
  text?: string;
}) {
  return (
    <div className="phead">
      <div>
        <h1>{title}</h1>
        {lead && <p className="imp-lead">{text}</p>}
      </div>
    </div>
  );
}

/** While the page checks the role (mockup 4): the heading and placeholders. */
export function ImportLoading() {
  return (
    <div className="imp" aria-busy="true">
      <ImportSteps />
      <ImportHeading />
      <div aria-hidden="true">
        <span className="imp-skel lg" />
        <span className="imp-skel" style={{ width: "60%" }} />
        <span className="imp-skel" style={{ width: "40%" }} />
      </div>
      <p className="sr" role="status">
        Loading the import page...
      </p>
    </div>
  );
}
