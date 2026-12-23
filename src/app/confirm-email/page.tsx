// The page behind the link sent to a new email address (E11 S142). It opens on any
// device, signed in or not: holding the link proves the mailbox.
import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { inspectEmailLink } from "@/server/auth/details";
import { AuthScreen } from "../_components/ui";
import { ConfirmCard } from "./confirm-card";
import { RefusedCard } from "./refused";

export const metadata: Metadata = {
  title: "Confirm your new address - Open Task",
  // The address holds the token; never send it to another site.
  referrer: "same-origin",
};

type Props = { searchParams: Promise<{ token?: string | string[] }> };

export default function ConfirmEmailPage({ searchParams }: Props) {
  return (
    <AuthScreen>
      <Suspense>
        <Confirm searchParams={searchParams} />
      </Suspense>
    </AuthScreen>
  );
}

// Rendering only reads the link, so mail scanners cannot use it up.
async function Confirm({ searchParams }: Props) {
  const { token } = await searchParams;
  await connection();
  const link = await inspectEmailLink(token);
  if (link.status !== "valid") return <RefusedCard link={link} />;
  return (
    <ConfirmCard
      token={token as string}
      email={link.email}
      businessName={link.businessName}
    />
  );
}
