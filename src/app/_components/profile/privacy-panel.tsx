"use client";

// The Privacy section of My profile, staff and portal (S92 mockup states 5, 5b,
// 6 and 6b): the notice that was accepted, and the WhatsApp consent switch.
// Turning it off asks first, and the server writes the consent record and cancels
// queued messages in the same transaction as the change; everything shown as
// saved comes from the server.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { Modal } from "@/app/(app)/people/modal";
import { useAction } from "@/app/(app)/people/use-action";
import { Alert, PATHS } from "@/app/(app)/settings/data-requests/parts";
import {
  PLACEHOLDER_TITLE,
  PRIVACY_NOTICE_PATH,
} from "@/lib/privacy-notice";
import { setWhatsAppConsent } from "./actions";
import type { PrivacyView, ProfileView } from "./view";
import { useWhatsAppState } from "./whatsapp-state";

type Notice =
  | { kind: "withdrawn"; skipped: number }
  | { kind: "granted" }
  | { kind: "failed" }
  | null;

const plural = (count: number) =>
  count === 1 ? "1 queued message was" : `${count} queued messages were`;

export function PrivacyPanel({
  screen,
  initial,
  privacy,
  portal,
}: {
  /** The membership the page was rendered for. */
  screen: string;
  initial: ProfileView;
  privacy: PrivacyView;
  /** Portal wording: approval reminders only. */
  portal: boolean;
}) {
  const id = useId();
  const router = useRouter();
  const whatsappState = useWhatsAppState();
  const { busy, run } = useAction();
  const [seen, setSeen] = useState(initial);
  const [view, setView] = useState(initial);
  const [target, setTarget] = useState<boolean | null>(null);
  const [asking, setAsking] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const [error, setError] = useState<string | null>(null);

  // A save elsewhere on the page (the phone form) refreshes this one.
  if (seen !== initial) {
    setSeen(initial);
    setView(initial);
  }

  const label = portal ? "WhatsApp approval reminders" : "WhatsApp reminders";
  const kind = portal ? "approval reminders" : "task reminders";

  function change(on: boolean) {
    setNotice(null);
    setError(null);
    setTarget(on);
    void run(
      () => setWhatsAppConsent(screen, on),
      (result) => {
        setTarget(null);
        if (result.status === "invalid" || result.status === "needphone") {
          return setError(result.error);
        }
        setView(result.view);
        whatsappState?.set({ phone: result.view.phone, on: result.view.on });
        setNotice(
          on ? { kind: "granted" } : { kind: "withdrawn", skipped: result.skipped },
        );
        // The phone form above shows the same choice.
        router.refresh();
      },
      () => {
        setTarget(null);
        setNotice({ kind: "failed" });
      },
    );
  }

  const shownOn = target ?? view.on;
  let detail: string;
  if (busy) detail = "Saving your choice...";
  else if (view.on) {
    detail = `You agreed to receive ${kind} on WhatsApp, saved ${view.onAt}.`;
  } else if (view.offAt) {
    detail = `You withdrew consent on ${view.offAt}. No WhatsApp messages are sent to you.`;
  } else {
    detail = `WhatsApp ${kind} are off. Turn this on to receive them; you need a phone number saved above first.`;
  }

  return (
    <section className="pfpanel pvpanel" aria-labelledby={`${id}-t`}>
      <h2 id={`${id}-t`}>Privacy</h2>
      {notice?.kind === "failed" && (
        <div className="alert alert-danger" role="alert">
          <strong>We could not save your choice.</strong> Nothing was changed.
          Try again.
        </div>
      )}
      {notice?.kind === "withdrawn" && (
        <Alert tone="ok" icon={PATHS.check} role="status">
          <p>
            <strong>WhatsApp consent withdrawn.</strong>
          </p>
          <p>
            Reminders have stopped.{" "}
            {notice.skipped > 0
              ? `${plural(notice.skipped)} cancelled.`
              : "No queued messages were waiting."}
          </p>
        </Alert>
      )}
      {notice?.kind === "granted" && (
        <div className="alert alert-info" role="status">
          <strong>WhatsApp consent saved.</strong> You agreed on {view.onAt}.
        </div>
      )}
      <dl className="pfacct">
        <div>
          <dt>Privacy notice</dt>
          <dd>
            {privacy.noticeVersion === null
              ? "Not accepted yet"
              : `Version ${privacy.noticeVersion} accepted on ${privacy.acceptedAt}`}
          </dd>
        </div>
      </dl>
      <p className="pvlink">
        <Link href={PRIVACY_NOTICE_PATH} target="_blank">
          Read the privacy notice<span className="sr"> (opens in a new tab)</span>
        </Link>{" "}
        ({PLACEHOLDER_TITLE.toLowerCase().replace(/\.$/, "")})
      </p>
      <div className="pvrow">
        <div>
          <p className="pvt" id={`${id}-l`}>
            {label}
          </p>
          <p className="pvd" id={`${id}-d`}>
            {detail}
          </p>
          {error && (
            <p className="pferror" role="alert">
              {error}
            </p>
          )}
        </div>
        <button
          type="button"
          role="switch"
          className="pvswitch"
          aria-checked={shownOn}
          aria-labelledby={`${id}-l`}
          aria-describedby={`${id}-d`}
          aria-disabled={busy || undefined}
          onClick={() => {
            if (busy) return;
            if (view.on) setAsking(true);
            else change(true);
          }}
        >
          <span className="pvtrack" aria-hidden="true" />
          {busy ? (
            <span className="spinner dark" aria-hidden="true" />
          ) : (
            <span className="pvstate">{shownOn ? "On" : "Off"}</span>
          )}
        </button>
      </div>
      <p className="sr" role="status" aria-live="polite">
        {busy
          ? target
            ? "Saving your choice..."
            : "Withdrawing consent..."
          : ""}
      </p>
      {asking && (
        <Modal
          title="Withdraw WhatsApp consent?"
          busy={false}
          onClose={() => setAsking(false)}
        >
          {(close) => (
            <div className="pvdialog">
              <p>If you withdraw consent:</p>
              <ul>
                <li>Reminders stop immediately.</li>
                {privacy.queued > 0 && (
                  <li>
                    Messages already queued for you ({privacy.queued} right
                    now) are cancelled and will not be sent.
                  </li>
                )}
                <li>
                  You can turn WhatsApp back on later. Your withdrawal time is
                  kept on record.
                </li>
              </ul>
              <div className="pvacts">
                <button
                  className="btn btn-secondary"
                  type="button"
                  data-autofocus
                  onClick={close}
                >
                  Cancel
                </button>
                <button
                  className="btn btn-danger"
                  type="button"
                  onClick={() => {
                    close();
                    change(false);
                  }}
                >
                  Withdraw consent
                </button>
              </div>
            </div>
          )}
        </Modal>
      )}
    </section>
  );
}
