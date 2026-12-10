// A task that is missing, not shared, another company's or another workspace's:
// all read alike, so nothing hints that it exists (S33 state 25).
import { PortalNotFound } from "../../../_components/portal-states";

export default function PortalTaskNotFound() {
  return (
    <PortalNotFound
      to={{ href: "/portal/projects", label: "Projects", text: "go back" }}
    />
  );
}
