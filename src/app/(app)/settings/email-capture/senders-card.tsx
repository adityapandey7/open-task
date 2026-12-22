"use client";

// Allowed senders: the add form, the list, and the inline remove confirmation
// (E10 S80 mockups "Adding", "Removing", "Populated", "Empty").
import { useRef, useState, useId } from "react";
import {
  checkSender,
  duplicateMessage,
  type SenderKind,
} from "@/lib/capture";
import { localFullDay } from "@/lib/dates";
import type { CaptureSettings, SenderView } from "@/server/work/capture";
import { addSenderAction, removeSenderAction } from "./actions";
import { Ico } from "./parts";

type Mapped = "idle" | "confirm" | "removing" | "failed";

const LOST = "You no longer have access to change this. Nothing was changed.";

export function SendersCard({
  screen,
  initial,
  clients,
  people,
  notify,
}: {
  screen: string;
  initial: SenderView[];
  clients: CaptureSettings["clients"];
  people: CaptureSettings["people"];
  notify: (text: string) => void;
}) {
  const ids = useId();
  const input = useRef<HTMLInputElement>(null);
  const [list, setList] = useState(initial);
  const [kind, setKind] = useState<SenderKind>("EMAIL");
  const [value, setValue] = useState("");
  const [mapTo, setMapTo] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [added, setAdded] = useState<string | null>(null);
  const [state, setState] = useState<Record<string, Mapped>>({});

  const fail = (message: string) => {
    setError(message);
    input.current?.focus();
  };

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    setAdded(null);
    const checked = checkSender(kind, value);
    if (!checked.ok) return fail(checked.message);
    if (list.some((s) => s.kind === kind && s.value === checked.value)) {
      return fail(duplicateMessage(checked.value));
    }
    setError(null);
    setSaving(true);
    let result: Awaited<ReturnType<typeof addSenderAction>>;
    try {
      result = await addSenderAction(screen, { kind, value, mapTo });
    } catch {
      setSaving(false);
      return fail("Could not add the sender. Nothing was changed. Try again.");
    }
    setSaving(false);
    if (result.status === "ok") {
      const { sender } = result;
      setList((now) => [...now, sender]);
      setValue("");
      setMapTo("");
      const what = sender.kind === "DOMAIN" ? "this domain" : "this address";
      setAdded(
        `${sender.value} added. Mail from ${what} is now read${
          sender.mappedTo?.startsWith("Client: ")
            ? ` and tasks are set to ${sender.mappedTo.slice(8)}`
            : sender.mappedTo
              ? ` and linked to ${sender.mappedTo.slice(8)}`
              : ""
        }.`,
      );
      return;
    }
    if (result.status === "invalid" || result.status === "duplicate") {
      return fail(result.message);
    }
    fail(
      result.status === "denied"
        ? LOST
        : "Could not add the sender. Nothing was changed. Try again.",
    );
  }

  async function remove(sender: SenderView) {
    setState((now) => ({ ...now, [sender.id]: "removing" }));
    let result: Awaited<ReturnType<typeof removeSenderAction>> | null = null;
    try {
      result = await removeSenderAction(screen, sender.id);
    } catch {
      // Falls through to the failed row.
    }
    if (result?.status === "ok") {
      setList((now) => now.filter((s) => s.id !== sender.id));
      notify(`${sender.value} removed.`);
      return;
    }
    setState((now) => ({ ...now, [sender.id]: "failed" }));
  }

  const label = kind === "EMAIL" ? "Email address" : "Domain";
  const msgId = `${ids}-msg`;

  return (
    <section className="ec-card" aria-labelledby={`${ids}-h`}>
      <h2 id={`${ids}-h`}>Allowed senders</h2>
      <p className="ec-sub">
        Add an email address or a whole domain. Optionally map a sender to a
        client or a person: the client is then set on tasks created from their
        mail. Mapping never lets mail change an existing task. Phone numbers are
        added by their owner in My profile, Phone and WhatsApp, and cannot be
        added or removed here.
      </p>
      <form
        className="ec-form"
        aria-label="Add an allowed sender"
        onSubmit={(event) => void submit(event)}
        noValidate
      >
        <div className="ec-field">
          <label htmlFor={`${ids}-kind`}>Type</label>
          <select
            id={`${ids}-kind`}
            value={kind}
            onChange={(event) => {
              setKind(event.target.value as SenderKind);
              setError(null);
            }}
          >
            <option value="EMAIL">Email address</option>
            <option value="DOMAIN">Domain</option>
          </select>
        </div>
        <div className={error ? "ec-field err" : "ec-field"}>
          <label htmlFor={`${ids}-value`}>{label}</label>
          <input
            id={`${ids}-value`}
            ref={input}
            type="text"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            placeholder={kind === "EMAIL" ? "name@example.com" : "northwind.example"}
            value={value}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? msgId : undefined}
            onChange={(event) => {
              setValue(event.target.value);
              if (error) setError(null);
            }}
          />
          {error && (
            <p className="ec-msg" id={msgId}>
              <Ico name="alert" />
              {error}
            </p>
          )}
        </div>
        <div className="ec-field">
          <label htmlFor={`${ids}-map`}>Map to (optional)</label>
          <select
            id={`${ids}-map`}
            value={mapTo}
            onChange={(event) => setMapTo(event.target.value)}
          >
            <option value="">No mapping</option>
            {clients.length > 0 && (
              <optgroup label="Clients">
                {clients.map((client) => (
                  <option key={client.id} value={`client:${client.id}`}>
                    Client: {client.name}
                  </option>
                ))}
              </optgroup>
            )}
            {people.length > 0 && (
              <optgroup label="People">
                {people.map((person) => (
                  <option key={person.id} value={`person:${person.id}`}>
                    Person: {person.label}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </div>
        <div className="ec-go">
          <button
            className="btn btn-primary"
            type="submit"
            aria-disabled={saving || undefined}
            aria-busy={saving || undefined}
          >
            {saving ? (
              <>
                <span className="ec-spin" aria-hidden="true" /> Adding
              </>
            ) : (
              "Add sender"
            )}
          </button>
        </div>
      </form>
      <div role="status" className="ec-live-inline">
        {added && (
          <div className="alert alert-info ec-added">
            <Ico name="done" />
            <p>{added}</p>
          </div>
        )}
      </div>

      {list.length === 0 ? (
        <div className="ec-empty">
          <h3>No senders allowed yet</h3>
          <p>
            Until you add one, every message is rejected unread. Start with your
            own address or a client&apos;s domain.
          </p>
        </div>
      ) : (
        <table className="ec-tbl">
          <thead>
            <tr>
              <th scope="col">Sender</th>
              <th scope="col">Type</th>
              <th scope="col">Mapped to</th>
              <th scope="col">Added</th>
              <th scope="col">
                <span className="sr">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {list.map((sender) => (
              <SenderRow
                key={sender.id}
                sender={sender}
                state={state[sender.id] ?? "idle"}
                set={(next) =>
                  setState((now) => ({ ...now, [sender.id]: next }))
                }
                remove={() => void remove(sender)}
              />
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

function SenderRow({
  sender,
  state,
  set,
  remove,
}: {
  sender: SenderView;
  state: Mapped;
  set: (state: Mapped) => void;
  remove: () => void;
}) {
  if (state === "confirm") {
    return (
      <tr className="confirm" role="alert">
        <td className="k" colSpan={4}>
          <strong>Stop reading mail from {sender.value}?</strong>
          <br />
          <span>
            Existing tasks stay as they are. New mail from this{" "}
            {sender.kind === "DOMAIN" ? "domain" : "address"} will be rejected
            and listed below.
          </span>
        </td>
        <td className="r">
          <button
            className="btn btn-secondary btn-small"
            type="button"
            onClick={() => set("idle")}
          >
            Keep
          </button>{" "}
          <button className="btn btn-danger btn-small" type="button" onClick={remove}>
            Remove sender
          </button>
        </td>
      </tr>
    );
  }
  if (state === "removing") {
    return (
      <tr className="removing" aria-busy="true">
        <td className="k" data-l="Sender">
          {sender.value}
        </td>
        <td data-l="Type">{kindBadge(sender)}</td>
        <td data-l="Mapped to">{sender.mappedTo ?? "Not mapped"}</td>
        <td data-l="Added">{localFullDay(sender.createdAt)}</td>
        <td className="r">
          <span className="ec-spin" aria-hidden="true" /> Removing...
        </td>
      </tr>
    );
  }
  if (state === "failed") {
    return (
      <tr className="confirm" role="alert">
        <td className="k" colSpan={4}>
          <strong>Could not remove {sender.value}.</strong>
          <br />
          <span>Nothing was changed. Check your connection and try again.</span>
        </td>
        <td className="r">
          <button
            className="btn btn-secondary btn-small"
            type="button"
            onClick={() => set("idle")}
          >
            Keep
          </button>{" "}
          <button className="btn btn-primary btn-small" type="button" onClick={remove}>
            Try again
          </button>
        </td>
      </tr>
    );
  }
  return (
    <tr>
      <td className="k" data-l="Sender">
        {sender.value}
      </td>
      <td data-l="Type">{kindBadge(sender)}</td>
      <td data-l="Mapped to">
        {sender.mappedTo ?? <span className="muted">Not mapped</span>}
      </td>
      <td data-l="Added">{localFullDay(sender.createdAt)}</td>
      <td className="r">
        {sender.readOnly ? (
          <span className="muted small">
            {sender.notReviewed ? "Replies not read yet" : "Set in their profile"}
          </span>
        ) : (
          <button
            className="btn ec-link danger btn-small"
            type="button"
            aria-label={`Remove ${sender.value}`}
            onClick={() => set("confirm")}
          >
            Remove
          </button>
        )}
      </td>
    </tr>
  );
}

const kindBadge = (sender: SenderView) =>
  sender.kind === "DOMAIN" ? (
    <span className="ec-badge">Domain</span>
  ) : (
    <>
      <span className="ec-badge grey">{sender.kind === "EMAIL" ? "Email" : "Phone"}</span>
      {sender.notReviewed && (
        <>
          {" "}
          <span className="ec-badge warn">Not reviewed</span>
        </>
      )}
    </>
  );
