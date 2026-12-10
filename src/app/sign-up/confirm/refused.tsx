import Link from "next/link";
import { Icon } from "../../_components/ui";

export type Refusal =
  | { status: "expired" }
  | { status: "used" }
  | { status: "has-account"; email: string };

export function RefusedCard(refusal: Refusal) {
  if (refusal.status === "expired") {
    return (
      <div className="card">
        <Icon name="clock" warn />
        <h1>This link has expired</h1>
        <p>
          Confirmation links work for 15 minutes. Start again to get a new one.
        </p>
        <Link className="btn btn-primary btn-block" href="/sign-up">
          Start again
        </Link>
      </div>
    );
  }
  if (refusal.status === "used") {
    return (
      <div className="card">
        <Icon name="link" warn />
        <h1>This link was already used</h1>
        <p>
          Each confirmation link works only once. If your workspace was created,
          sign in to open it.
        </p>
        <Link className="btn btn-primary btn-block" href="/sign-in">
          Go to sign in
        </Link>
        <p className="small center">
          <Link href="/sign-up">Start again</Link>
        </p>
      </div>
    );
  }
  return (
    <div className="card">
      <Icon name="enter" warn />
      <h1>You already have an account</h1>
      <p>
        <strong>{refusal.email}</strong> already belongs to a workspace, so no
        new one was created.
      </p>
      <Link className="btn btn-primary btn-block" href="/sign-in">
        Go to sign in
      </Link>
    </div>
  );
}
