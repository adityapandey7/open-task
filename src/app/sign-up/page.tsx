import type { Metadata } from "next";
import { Suspense } from "react";
import { getActor } from "@/server/auth/session";
import { AuthScreen } from "../_components/ui";
import { HasWorkspace } from "./has-workspace";
import { SignUpFlow } from "./sign-up-flow";

export const metadata: Metadata = {
  title: "Create your workspace - Open Task",
};

export default function SignUpPage() {
  return (
    <AuthScreen>
      <Suspense>
        <SignUp />
      </Suspense>
    </AuthScreen>
  );
}

// One workspace per account, so someone signed in gets no form.
async function SignUp() {
  const actor = await getActor();
  return actor ? <HasWorkspace email={actor.email} /> : <SignUpFlow />;
}
