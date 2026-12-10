"use client";

import { AREAS } from "@/server/policy/areas";
import { LoadFailed } from "../_components/load-failed";
import { useAreaLabel } from "../_components/shell-context";
import PageError from "../error";

export default function ClientsError({ retry }: { retry: () => void }) {
  const label = useAreaLabel("clients");
  // A Client user's company page keeps the general message.
  if (label !== AREAS.clients.label) return <PageError retry={retry} />;
  return <LoadFailed title={label} what="your clients" retry={retry} />;
}
