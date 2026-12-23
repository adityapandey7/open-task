import { Icon } from "../_components/ui";

const COPY = {
  expired: {
    icon: "clock",
    title: "This link has expired",
    text: "Links to a new address work for 24 hours. Your address is not changed. Sign in with your old one and ask for a new link in My profile.",
  },
  used: {
    icon: "link",
    title: "This link was already used",
    text: "Your address is changed. Sign in with the new one.",
  },
  cancelled: {
    icon: "link",
    title: "This link no longer works",
    text: "The change was cancelled, or a newer link was sent. If you still want to change your address, use the newest email.",
  },
} as const;

/** A full load: earlier signed-in pages in this tab must not come back. */
export function ToSignIn({ children }: { children: string }) {
  return (
    // eslint-disable-next-line @next/next/no-html-link-for-pages
    <a className="btn btn-primary btn-block" href="/sign-in">
      {children}
    </a>
  );
}

export function RefusedCard({
  link,
}: {
  link: { status: keyof typeof COPY } | { status: "in-use"; email: string };
}) {
  if (link.status === "in-use") {
    return (
      <div className="card">
        <Icon name="mail" warn />
        <h1>This address cannot be used</h1>
        <p>
          <strong>{link.email}</strong> has its own Open Task account now. Each
          address can have only one, so nothing was changed. Sign in with your old
          address and choose another one.
        </p>
        <ToSignIn>Go to sign in</ToSignIn>
      </div>
    );
  }
  const { icon, title, text } = COPY[link.status];
  return (
    <div className="card">
      <Icon name={icon} warn />
      <h1>{title}</h1>
      <p>{text}</p>
      <ToSignIn>Go to sign in</ToSignIn>
    </div>
  );
}
