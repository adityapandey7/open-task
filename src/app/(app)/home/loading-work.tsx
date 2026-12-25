"use client";

import { useAreaLabel } from "../_components/shell-context";
import { PageLoading } from "../_components/states";
import { AREAS } from "@/server/policy/areas";

const Section = ({ title }: { title: string }) => (
  <div className="wsec">
    <h2>{title}</h2>
    <div className="skelwrap" aria-hidden="true">
      <ul className="rows">
        {[0, 1, 2].map((row) => (
          <li className="row" key={row}>
            <span className="skel" style={{ width: "70%" }} />
            <span className="skel" style={{ width: "90%" }} />
            <span className="skel" style={{ width: "60%" }} />
          </li>
        ))}
      </ul>
    </div>
  </div>
);

export function MyWorkLoading() {
  const label = useAreaLabel("home");
  // A Client user sees a placeholder here, not My Work.
  if (label !== AREAS.home.label) return <PageLoading title={label} />;
  return (
    <div className="mw">
      <div className="phead">
        <div>
          <h1>{label}</h1>
        </div>
      </div>
      <p role="status" className="sr">
        Loading your work...
      </p>
      <Section title="Overdue" />
      <Section title="Today" />
      <Section title="Upcoming" />
    </div>
  );
}
