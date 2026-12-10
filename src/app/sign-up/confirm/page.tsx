import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { inspectSignUpLink } from "@/server/auth/sign-up";
import { AuthScreen } from "../../_components/ui";
import { ConfirmCard } from "./confirm-card";
import { RefusedCard } from "./refused";

export const metadata: Metadata = {
  title: "Confirm your new workspace - Open Task",
  // The address holds the token; never send it to another site.
  referrer: "same-origin",
};

type Props = { searchParams: Promise<{ token?: string | string[] }> };

export default function ConfirmPage({ searchParams }: Props) {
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
  const link = await inspectSignUpLink(token);
  if (link.status !== "valid") return <RefusedCard {...link} />;
  const { businessName, name, email } = link;
  return (
    <ConfirmCard
      token={token as string}
      details={{ businessName, name, email }}
    />
  );
}
