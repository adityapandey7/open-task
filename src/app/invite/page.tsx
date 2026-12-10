import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { inspectInviteLink } from "@/server/auth/invites";
import { getActor } from "@/server/auth/session";
import { ROLE_LABELS } from "@/server/policy/areas";
import { AuthScreen } from "../_components/ui";
import { JoinCard } from "./join-card";
import { RefusedCard } from "./refused";
import { SignedInElsewhere } from "./signed-in-elsewhere";

export const metadata: Metadata = {
  title: "Join a workspace - Open Task",
  // The address holds the token; never send it to another site.
  referrer: "same-origin",
};

type Props = { searchParams: Promise<{ token?: string | string[] }> };

export default function InvitePage({ searchParams }: Props) {
  return (
    <AuthScreen>
      <Suspense>
        <Invite searchParams={searchParams} />
      </Suspense>
    </AuthScreen>
  );
}

// Rendering only reads the link, so mail scanners cannot use it up.
async function Invite({ searchParams }: Props) {
  const { token } = await searchParams;
  await connection();
  const link = await inspectInviteLink(token);
  if (link.status !== "valid") return <RefusedCard {...link} />;
  const actor = await getActor();
  if (actor && actor.email !== link.email) {
    return <SignedInElsewhere invited={link.email} current={actor.email} />;
  }
  return (
    <JoinCard
      token={token as string}
      businessName={link.businessName}
      inviterName={link.inviterName}
      email={link.email}
      role={ROLE_LABELS[link.role]}
      clientName={link.clientName}
    />
  );
}
