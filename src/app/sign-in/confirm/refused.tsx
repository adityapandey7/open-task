import Link from "next/link";
import { Icon } from "../../_components/ui";

const COPY = {
  expired: {
    icon: "clock",
    title: "This link has expired",
    text: "Sign-in links work for 15 minutes. Request a new one to continue.",
  },
  used: {
    icon: "link",
    title: "This link was already used",
    text: "Each sign-in link works only once. Request a new one to continue.",
  },
} as const;

export function RefusedCard({ reason }: { reason: keyof typeof COPY }) {
  const { icon, title, text } = COPY[reason];
  return (
    <div className="card">
      <Icon name={icon} warn />
      <h1>{title}</h1>
      <p>{text}</p>
      <Link className="btn btn-primary btn-block" href="/sign-in">
        Request a new link
      </Link>
    </div>
  );
}
