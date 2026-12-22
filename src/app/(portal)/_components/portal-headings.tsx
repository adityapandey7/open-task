"use client";

// The heading and lead text of the portal pages, the same while a page loads as
// when it is there (S115). A loading screen cannot read the viewer, so the names
// in these texts come from the shell around it, which already shows them.
import { createContext, useContext, type ReactNode } from "react";

interface Names {
  workspaceName: string;
  companyName: string;
}

const PortalNames = createContext<Names>({ workspaceName: "", companyName: "" });

/** Around the pages of the portal: the shell gives the names. */
export function PortalNamesProvider({
  workspaceName,
  companyName,
  children,
}: Names & { children: ReactNode }) {
  return (
    <PortalNames value={{ workspaceName, companyName }}>{children}</PortalNames>
  );
}

export function HomeHeading() {
  const { workspaceName } = useContext(PortalNames);
  return (
    <>
      <h1>Home</h1>
      <p className="lead">Where your work with {workspaceName} stands.</p>
    </>
  );
}

export function ApprovalsHeading() {
  const { companyName } = useContext(PortalNames);
  return (
    <>
      <h1>Approvals</h1>
      <p className="lead">
        Versions your team has sent for your decision. Anyone at {companyName}{" "}
        can decide.
      </p>
    </>
  );
}

export function ActivityHeading() {
  const { workspaceName, companyName } = useContext(PortalNames);
  return (
    <>
      <h1>Activity</h1>
      <p className="lead">
        What has happened on the work {workspaceName} has shared with{" "}
        {companyName}, newest first. Times are in India Standard Time.
      </p>
    </>
  );
}

export function PeopleHeading() {
  const { workspaceName, companyName } = useContext(PortalNames);
  return (
    <>
      <h1>People at {companyName}</h1>
      <p className="lead">
        Colleagues who can see the work {workspaceName} shares with{" "}
        {companyName}.
      </p>
    </>
  );
}
