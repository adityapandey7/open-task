// A placeholder until the app shell (S10): the signed-in header and nothing else.
import type { Metadata } from "next";
import { Suspense } from "react";
import { requireActor } from "@/server/auth/session";
import { SignedInScreen } from "./signed-in-screen";

export const metadata: Metadata = {
  title: "Open Task",
};

export default function HomePage() {
  return (
    <Suspense>
      <SignedIn />
    </Suspense>
  );
}

async function SignedIn() {
  const actor = await requireActor();
  return (
    <SignedInScreen name={actor.name} email={actor.email}>
      <h1>You are signed in</h1>
      <p>Your work will appear here.</p>
    </SignedInScreen>
  );
}
