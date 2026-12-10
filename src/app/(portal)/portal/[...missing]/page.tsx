// Any portal address no other page claims, so that "Page not found" keeps the
// portal shell.
import type { Metadata } from "next";
import { PortalPage } from "../../_components/portal-page";
import { PortalNotFound } from "../../_components/portal-states";

export const metadata: Metadata = {
  title: "Page not found - Open Task",
};

export default function PortalMissingPage() {
  return <PortalPage>{() => <PortalNotFound />}</PortalPage>;
}
