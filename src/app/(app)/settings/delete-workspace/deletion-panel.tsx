"use client";

// Delete workspace (E11 S146): what happens and the button that asks for it, or the
// date and the way out while it waits. Which of the two is the server's to say.
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { BACKUPS_TEXT } from "@/lib/data-requests";
import { localFullWeekdayDay, localTime } from "@/lib/dates";
import { daysLeftText, DELETION_WAIT_DAYS } from "@/lib/workspace-deletion";
import { Alert, PATHS } from "../data-requests/parts";
import { cancelDeletionAction, planDeletionAction } from "./actions";
import { PlanDialog } from "./plan-dialog";

export interface Planned {
  dueAt: Date;
  plannedAt: Date;
  plannedBy: string;
}

type Message =
  | "planned"
  | "already-planned"
  | "cancelled"
  | "already-cancelled"
  | "not-cancelled"
  | "denied"
  | "signed-out";

const MESSAGES: Record<Message, { bad?: true; strong: string; text: string }> = {
  planned: {
    strong: "The deletion is planned.",
    text: "Every Admin gets an email about it.",
  },
  "already-planned": {
    strong: "The deletion was planned already.",
    text: "Another Admin was quicker. Their date counts.",
  },
  cancelled: {
    strong: "The deletion is cancelled.",
    text: "Nothing was deleted. Every Admin gets an email about it.",
  },
  "already-cancelled": {
    strong: "The deletion was cancelled already.",
    text: "Another Admin was quicker. Nothing was deleted.",
  },
  "not-cancelled": {
    bad: true,
    strong: "The deletion is still planned.",
    text: "Cancelling could not be saved. Please try again.",
  },
  denied: {
    bad: true,
    strong: "Nothing was changed.",
    text: "Your role changed. Only Admins can do this.",
  },
  "signed-out": {
    bad: true,
    strong: "You have been signed out.",
    text: "Nothing was changed. Sign in again and try again.",
  },
};

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function DeletionPanel({
  screen,
  workspaceName,
  team,
  clients,
  planned,
}: {
  screen: string;
  workspaceName: string;
  team: number;
  clients: number;
  planned: Planned | null;
}) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [message, setMessage] = useState<Message | null>(null);
  const said = useRef<HTMLDivElement>(null);

  // The button that was pressed is gone, or says something else, once it is saved.
  useEffect(() => {
    if (message !== null && !MESSAGES[message].bad) said.current?.focus();
  }, [message]);

  function stopped(status: string): Message | null {
    if (status === "stale-screen") {
      window.location.reload();
      return null;
    }
    if (status === "forbidden") return "denied";
    return status === "signed-out" ? "signed-out" : null;
  }

  async function plan(typed: string) {
    setBusy(true);
    setFailed(false);
    setMessage(null);
    try {
      const { status } = await planDeletionAction(screen, typed);
      if (status === "failed" || status === "wrong-name") return setFailed(true);
      setAsking(false);
      if (status === "planned") setMessage("planned");
      else if (status === "already") setMessage("already-planned");
      else setMessage(stopped(status));
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  async function cancel() {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    try {
      const { status } = await cancelDeletionAction(screen);
      if (status === "cancelled") setMessage("cancelled");
      else if (status === "none") setMessage("already-cancelled");
      else setMessage(status === "failed" ? "not-cancelled" : stopped(status));
    } catch {
      setMessage("not-cancelled");
    } finally {
      setBusy(false);
    }
  }

  const shown = message && MESSAGES[message];
  return (
    <div className="xp dw">
      <p className="xp-crumb">
        <Link href="/settings">&larr; Settings</Link>
      </p>
      <h1>Delete workspace</h1>
      {!planned && (
        <p className="xp-lead">
          This removes {workspaceName} and everything in it, for everyone. You have{" "}
          {DELETION_WAIT_DAYS} days to change your mind.
        </p>
      )}
      <div ref={said} tabIndex={-1} className="dw-said">
        {shown && (
          <Alert
            tone={shown.bad ? "danger" : "ok"}
            icon={shown.bad ? PATHS.warn : PATHS.check}
            role={shown.bad ? "alert" : "status"}
          >
            <p>
              <strong>{shown.strong}</strong> {shown.text}
            </p>
          </Alert>
        )}
      </div>
      {planned ? (
        <Waiting planned={planned} busy={busy} onCancel={cancel} />
      ) : (
        <Explained
          accounts={
            clients === 0
              ? `your ${count(team, "team member", "team members")}`
              : `your ${count(team, "team member", "team members")} and ${count(clients, "client user", "client users")}`
          }
          onAsk={() => {
            setFailed(false);
            setAsking(true);
          }}
        />
      )}
      <PlanDialog
        open={asking}
        workspaceName={workspaceName}
        people={team + clients}
        busy={busy}
        failed={failed}
        onCancel={() => setAsking(false)}
        onConfirm={plan}
      />
    </div>
  );
}

function Explained({ accounts, onAsk }: { accounts: string; onAsk: () => void }) {
  return (
    <>
      <section className="xp-card" aria-labelledby="dw-copy">
        <h2 id="dw-copy">Keep a copy first</h2>
        <p className="xp-muted">
          After the deletion the workspace cannot be brought back. The export has all
          records and files.
        </p>
        <div className="xp-acts">
          <Link className="btn btn-secondary" href="/settings/export">
            Export workspace data
          </Link>
        </div>
      </section>
      <section className="xp-card" aria-labelledby="dw-what">
        <h2 id="dw-what">What happens</h2>
        <h3>For {DELETION_WAIT_DAYS} days</h3>
        <ul className="xp-inc">
          <li>
            Everything works as before. Your team sees the date at the top of every page.
          </li>
          <li>
            Any Admin can cancel. All Admins get an email now, and one more the day before.
          </li>
          <li>Client users are not told by the app. Please tell them yourself.</li>
        </ul>
        <h3>Then it is deleted</h3>
        <ul className="xp-inc">
          <li>
            All tasks, comments, files, approvals, clients, projects, settings and history.
          </li>
          <li>
            The accounts of {accounts}. They are signed out, and links in emails they
            received stop working.
          </li>
        </ul>
        <h3>What stays</h3>
        <ul className="xp-inc">
          <li>{BACKUPS_TEXT}</li>
          <li>
            The date of the deletion, and when someone accepted the privacy notice or
            allowed WhatsApp. Both without names.
          </li>
          <li>Emails and WhatsApp messages that people already received.</li>
        </ul>
        <div className="xp-acts xp-top">
          <button className="btn btn-danger" type="button" onClick={onAsk}>
            Delete this workspace
          </button>
        </div>
      </section>
    </>
  );
}

function Waiting({
  planned: { dueAt, plannedAt, plannedBy },
  busy,
  onCancel,
}: {
  planned: Planned;
  busy: boolean;
  onCancel: () => void;
}) {
  // The day can change between the server's drawing and this one.
  const [now] = useState(() => new Date());
  return (
    <>
      <section className="xp-card dw-date" aria-label="The planned deletion">
        <p className="dw-when">
          {localFullWeekdayDay(dueAt)}, about {localTime(dueAt)}
        </p>
        <p className="xp-muted">
          <span suppressHydrationWarning>{daysLeftText(dueAt, now)}</span> {plannedBy}{" "}
          asked for it on {localFullWeekdayDay(plannedAt)}, {localTime(plannedAt)}. Until
          then everything works as before.
        </p>
        <div className="xp-acts">
          <button
            className={`btn btn-primary${busy ? " xp-busy" : ""}`}
            type="button"
            aria-busy={busy || undefined}
            aria-disabled={busy || undefined}
            onClick={onCancel}
          >
            {busy ? "Cancelling..." : "Cancel the deletion"}
          </button>
          <Link className="btn btn-secondary" href="/settings/export">
            Export workspace data
          </Link>
        </div>
      </section>
      <section className="xp-card" aria-labelledby="dw-before">
        <h2 id="dw-before">Before that day</h2>
        <ul className="xp-inc">
          <li>Export what you want to keep, and open the file to check it.</li>
          <li>
            Tell your clients. The app does not tell them, and their approval links stop
            working.
          </li>
        </ul>
      </section>
    </>
  );
}
