import Link from "next/link";
import { Icon } from "../_components/ui";

type Props =
  | { status: "expired" }
  | { status: "used"; client?: boolean }
  | { status: "has-account"; email: string; client?: boolean };

export function RefusedCard(props: Props) {
  if (props.status === "expired") {
    return (
      <div className="card">
        <Icon name="clock" warn />
        <h1>This invitation is no longer valid</h1>
        <p>
          It may have expired or been replaced. Ask the person who invited you to
          send a new one.
        </p>
        <Link className="btn btn-secondary btn-block" href="/sign-in">
          Go to sign in
        </Link>
      </div>
    );
  }
  return (
    <div className="card">
      <Icon name={props.status === "used" ? "link" : "enter"} warn />
      {props.status !== "has-account" ? (
        <>
          <h1>This link was already used</h1>
          <p>
            If you have joined, sign in to open your{" "}
            {props.client ? "portal" : "workspace"}.
          </p>
        </>
      ) : (
        <>
          <h1>You already have an account</h1>
          <p>
            <strong>{props.email}</strong>{" "}
            {props.client ? "is already in use" : "already belongs to a workspace"}.
            Ask to be invited with a different email address.
          </p>
        </>
      )}
      <Link className="btn btn-primary btn-block" href="/sign-in">
        Go to sign in
      </Link>
    </div>
  );
}
