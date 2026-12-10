import type { Metadata } from "next";
import { Suspense } from "react";
import { DiscardSignedInDocument } from "../_components/signed-in-document";
import { AuthScreen } from "../_components/ui";
import { SignInFlow } from "./sign-in-flow";

export const metadata: Metadata = {
  title: "Sign in - Open Task",
};

type Props = { searchParams: Promise<{ notice?: string | string[] }> };

export default function SignInPage({ searchParams }: Props) {
  return (
    <AuthScreen>
      <DiscardSignedInDocument />
      <Suspense>
        <SignIn searchParams={searchParams} />
      </Suspense>
    </AuthScreen>
  );
}

// `notice` only picks one of two fixed messages. There is deliberately no
// "return to" parameter: signing in always leads to the same page.
async function SignIn({ searchParams }: Props) {
  const { notice } = await searchParams;
  return (
    <SignInFlow
      notice={notice === "signed-out" || notice === "required" ? notice : null}
    />
  );
}
