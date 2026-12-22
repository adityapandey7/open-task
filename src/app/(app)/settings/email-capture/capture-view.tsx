"use client";

// Settings > Email capture (E10 S80): forwarding addresses, allowed senders and
// the messages that were not turned into work. Admin only; the server checks
// the role on every change, so what is hidden here is for convenience.
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { reasonLabel, shortHash } from "@/lib/capture";
import { moment } from "@/lib/dates";
import type {
  AddressView,
  CaptureSettings,
  ProjectAddressView,
} from "@/server/work/capture";
import { EmailMark, WhatsAppMark } from "../../tasks/email-mark";
import { rotateAddressAction, setAddressActiveAction } from "./actions";
import { SendersCard } from "./senders-card";
import { Head, Ico } from "./parts";

const SHOWN = 10;
const WORKSPACE = "workspace";

type Busy = "toggle" | "rotate";

interface Row {
  key: string;
  who: string;
  sub: string;
  address: AddressView | null;
}

const LOST = "You no longer have access to change this. Nothing was changed.";
const FAILED = "Nothing was changed. Check your connection and try again.";

export function CaptureView({
  screen,
  settings,
}: {
  screen: string;
  settings: CaptureSettings;
}) {
  const [workspace, setWorkspace] = useState(settings.workspace);
  const [projects, setProjects] = useState<ProjectAddressView[]>(
    settings.projects,
  );
  const [busy, setBusy] = useState<Record<string, Busy | undefined>>({});
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [copied, setCopied] = useState<string | null>(null);
  const [toast, setToast] = useState<{ text: string; n: number } | null>(null);
  const [rotating, setRotating] = useState<Row | null>(null);
  const [shown, setShown] = useState(SHOWN);

  const notify = (text: string) => setToast((now) => ({ text, n: (now?.n ?? 0) + 1 }));

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(null), 2000);
    return () => clearTimeout(timer);
  }, [copied]);

  const rows: Row[] = [
    {
      key: WORKSPACE,
      who: "Workspace",
      sub: "Tasks go to the Inbox",
      address: workspace,
    },
    ...projects.map((project) => ({
      key: project.projectId,
      who: project.name,
      sub: project.clientName,
      address: project.address,
    })),
  ];

  function store(row: Row, address: AddressView) {
    if (row.key === WORKSPACE) setWorkspace(address);
    else {
      setProjects((now) =>
        now.map((p) => (p.projectId === row.key ? { ...p, address } : p)),
      );
    }
  }

  const setRowBusy = (key: string, value: Busy | undefined) =>
    setBusy((now) => ({ ...now, [key]: value }));
  const setRowError = (key: string, value: string | undefined) =>
    setErrors((now) => ({ ...now, [key]: value }));

  async function copy(row: Row) {
    if (!row.address) return;
    try {
      await navigator.clipboard.writeText(row.address.email);
      setCopied(row.key);
      notify(`${row.who} address copied to the clipboard.`);
    } catch {
      notify("Could not copy. Select the address and copy it by hand.");
    }
  }

  async function toggle(row: Row, on: boolean) {
    if (busy[row.key]) return;
    setRowError(row.key, undefined);
    setRowBusy(row.key, "toggle");
    try {
      const result = await setAddressActiveAction(
        screen,
        row.key === WORKSPACE
          ? { addressId: row.address?.id }
          : { projectId: row.key },
        on,
      );
      if (result.status === "ok") {
        store(row, result.address);
        notify(`${row.who} address turned ${on ? "on" : "off"}.`);
      } else {
        setRowError(row.key, result.status === "denied" ? LOST : FAILED);
      }
    } catch {
      setRowError(row.key, FAILED);
    } finally {
      setRowBusy(row.key, undefined);
    }
  }

  async function rotate(row: Row) {
    const id = row.address?.id;
    setRotating(null);
    if (!id) return;
    setRowError(row.key, undefined);
    setRowBusy(row.key, "rotate");
    try {
      const result = await rotateAddressAction(screen, id);
      if (result.status === "ok") {
        store(row, result.address);
        notify("Address rotated. Update anything that forwards to it.");
      } else {
        setRowError(row.key, result.status === "denied" ? LOST : FAILED);
      }
    } catch {
      setRowError(row.key, FAILED);
    } finally {
      setRowBusy(row.key, undefined);
    }
  }

  const { unmatched } = settings;
  const visible = unmatched.rows.slice(0, shown);

  return (
    <div className="ec">
      <Head intro />

      <section className="ec-card" aria-labelledby="ec-addr-h">
        <h2 id="ec-addr-h">Forwarding addresses</h2>
        <p className="ec-sub">
          Anyone who knows an address can send to it, but only allowed senders
          are read. Rotate an address if it has been shared too widely.
        </p>
        <ul className="ec-addrs">
          {rows.map((row) => (
            <AddressRow
              key={row.key}
              row={row}
              busy={busy[row.key]}
              error={errors[row.key]}
              copied={copied === row.key}
              onCopy={() => void copy(row)}
              onRotate={() => setRotating(row)}
              onToggle={(on) => void toggle(row, on)}
            />
          ))}
        </ul>
        {projects.length === 0 ? (
          <div className="ec-empty">
            <h3>No projects yet</h3>
            <p>
              Once a client has a project, it is listed here with its own
              address, off until you turn it on.
            </p>
          </div>
        ) : (
          <p className="ec-rowfoot">
            {projects.length === 1 ? "1 project" : `${projects.length} projects`}.
            A project has no address until you turn its switch on.
          </p>
        )}
      </section>

      <SendersCard
        screen={screen}
        initial={settings.senders}
        clients={settings.clients}
        people={settings.people}
        notify={notify}
      />

      <section className="ec-card" aria-labelledby="ec-msg-h">
        <h2 id="ec-msg-h">Messages not turned into work</h2>
        <p className="ec-sub">
          The last 30 days. Only details about the message are kept: no subject
          and no text. Nothing here can be opened or replied to.
        </p>
        {unmatched.rows.length === 0 ? (
          <div className="ec-empty">
            <h3>Nothing here</h3>
            <p>
              Messages that are rejected or do not match a task will be listed
              here.
            </p>
          </div>
        ) : (
          <>
            <table className="ec-tbl">
              <thead>
                <tr>
                  <th scope="col">Received</th>
                  <th scope="col">Channel</th>
                  <th scope="col">Sender (hash)</th>
                  <th scope="col">Sent to</th>
                  <th scope="col">Task</th>
                  <th scope="col">Reason</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((message) => {
                  const reason = reasonLabel(message.outcome, message.reason);
                  return (
                    <tr key={message.id}>
                      <td data-l="Received">{moment(message.receivedAt)}</td>
                      <td data-l="Channel">
                        {message.channel === "WHATSAPP" ? <WhatsAppMark /> : <EmailMark />}
                      </td>
                      <td className="mono" data-l="Sender">
                        {shortHash(message.senderHash)}
                      </td>
                      <td data-l="Sent to">{message.sentTo}</td>
                      <td data-l="Task">
                        {message.taskKey ? (
                          <Link href={`/tasks/${message.taskKey}`}>{message.taskKey}</Link>
                        ) : (
                          <span className="muted">None</span>
                        )}
                      </td>
                      <td data-l="Reason">
                        <span className={`ec-badge ${reason.tone}`}>
                          {reason.text}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <p className="ec-rowfoot">
              Showing {visible.length} of {unmatched.total}.{" "}
              {shown < unmatched.rows.length && (
                <button
                  className="ec-more"
                  type="button"
                  onClick={() => setShown((n) => n + SHOWN)}
                >
                  Show more
                </button>
              )}
            </p>
          </>
        )}
      </section>

      <RotateDialog
        row={rotating}
        onCancel={() => setRotating(null)}
        onConfirm={(row) => void rotate(row)}
      />

      <div className="ec-live" role="status">
        {toast && (
          <div className="ec-toast" key={toast.n}>
            <Ico name="done" />
            <span>{toast.text}</span>
          </div>
        )}
      </div>
    </div>
  );
}

function AddressRow({
  row,
  busy,
  error,
  copied,
  onCopy,
  onRotate,
  onToggle,
}: {
  row: Row;
  busy: Busy | undefined;
  error: string | undefined;
  copied: boolean;
  onCopy: () => void;
  onRotate: () => void;
  onToggle: (on: boolean) => void;
}) {
  const { address } = row;
  const on = address?.active ?? false;
  const rotating = busy === "rotate";
  return (
    <li className={address && !on ? "ec-addr is-off" : "ec-addr"}>
      <div className="ec-who">
        {row.who}{" "}
        {address && !on && <span className="ec-badge off">Off</span>}
        <small>{row.sub}</small>
      </div>
      {rotating ? (
        <code className="muted" aria-busy="true">
          Creating a new address...
        </code>
      ) : address ? (
        <code data-testid="address">{address.email}</code>
      ) : (
        <span className="ec-none">No address yet. Turn it on to create one.</span>
      )}
      <div className="ec-acts">
        {address && (
          <>
            <button
              className="btn btn-secondary btn-small"
              type="button"
              aria-label={`Copy ${row.who} address`}
              aria-disabled={rotating || undefined}
              onClick={() => {
                if (!rotating) onCopy();
              }}
            >
              {copied ? (
                <>
                  <Ico name="check" /> Copied
                </>
              ) : (
                <>
                  <Ico name="copy" /> Copy
                </>
              )}
            </button>
            <button
              className="btn btn-secondary btn-small"
              type="button"
              aria-label={`Rotate ${row.who} address`}
              aria-disabled={rotating || undefined}
              aria-busy={rotating || undefined}
              onClick={() => {
                if (!rotating) onRotate();
              }}
            >
              {rotating ? (
                <>
                  <span className="ec-spin" aria-hidden="true" /> Rotating
                </>
              ) : (
                "Rotate"
              )}
            </button>
          </>
        )}
        <button
          className={on ? "ec-switch" : "ec-switch off"}
          type="button"
          role="switch"
          aria-checked={on}
          aria-label={`${row.who} address`}
          aria-busy={busy === "toggle" || undefined}
          aria-disabled={busy !== undefined || undefined}
          onClick={() => {
            if (!busy) onToggle(!on);
          }}
        >
          <span className="track" aria-hidden="true" />
          <span aria-hidden="true">{on ? "On" : "Off"}</span>
        </button>
      </div>
      {error && (
        <p className="ec-msg ec-rowerr" role="alert">
          <Ico name="alert" />
          {error}
        </p>
      )}
    </li>
  );
}

/** The rotate confirmation: focus starts on Cancel, Escape cancels. */
function RotateDialog({
  row,
  onCancel,
  onConfirm,
}: {
  row: Row | null;
  onCancel: () => void;
  onConfirm: (row: Row) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  // Kept while the dialog closes, so that its text does not blank first.
  const [last, setLast] = useState<Row | null>(row);
  if (row && row !== last) setLast(row);
  const shown = row ?? last;

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (row && !element.open) {
      element.showModal();
      cancel.current?.focus();
    }
    if (!row && element.open) element.close();
  }, [row]);

  return (
    <dialog
      ref={dialog}
      className="dialog ec-dialog"
      role="alertdialog"
      aria-labelledby="ec-rot-t"
      aria-describedby="ec-rot-d"
      onClose={onCancel}
    >
      <h2 id="ec-rot-t">Rotate the {shown?.who} address?</h2>
      <div id="ec-rot-d">
        <p>
          A new address is created and this one stops working straight away.
          Mail sent to the old address will be rejected and listed under
          &quot;Messages not turned into work&quot;. The old address cannot be
          restored.
        </p>
      </div>
      <p>
        <span className="muted">Current address</span>
        <br />
        <code>{shown?.address?.email}</code>
      </p>
      <p className="muted">
        Rules and forwarding set up in your mail app need the new address.
      </p>
      <div className="ec-dfoot">
        <button
          className="btn btn-secondary"
          type="button"
          ref={cancel}
          data-autofocus
          onClick={onCancel}
        >
          Cancel
        </button>
        <button
          className="btn btn-danger"
          type="button"
          onClick={() => row && onConfirm(row)}
        >
          Rotate address
        </button>
      </div>
    </dialog>
  );
}
