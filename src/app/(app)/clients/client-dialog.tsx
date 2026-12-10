"use client";

// New client and Edit client (S12 mockup). The server enforces every rule.
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { checkClientName, listNames } from "@/lib/client-work";
import type { ClientSummary, ManagerChoice } from "@/server/work/clients";
import { Busy } from "../../_components/ui";
import { Modal } from "../people/modal";
import type { Notice } from "../people/notice";
import { useAction } from "../people/use-action";
import { createClient, updateClient } from "./actions";
import { NameField } from "./name-field";

function saved(client: ClientSummary, isNew: boolean): Notice {
  if (!isNew) {
    return { tone: "info", title: `Changes to ${client.name} saved.` };
  }
  const names = client.managers.map((manager) => manager.name);
  const text =
    names.length === 0
      ? "No Manager assigned."
      : names.length === 1
        ? `${names[0]} is its Manager.`
        : `${listNames(names)} are its Managers.`;
  return { tone: "info", title: `${client.name} added.`, text };
}

export function ClientDialog({
  viewer,
  client,
  choices,
  onNotice,
  onClose,
}: {
  viewer: string;
  /** The client being edited; none for a new one. */
  client?: ClientSummary;
  choices: ManagerChoice[];
  onNotice: (notice: Notice) => void;
  onClose: () => void;
}) {
  // As it was when the dialog opened.
  const [before] = useState(client);
  const { busy, run } = useAction();
  const [name, setName] = useState(before?.name ?? "");
  const [chosen, setChosen] = useState<string[]>(
    () => before?.managers.map((manager) => manager.id) ?? [],
  );
  const [nameError, setNameError] = useState<{ message: string } | null>(null);
  const [managersError, setManagersError] = useState<string | null>(null);
  const [problem, setProblem] = useState<"failed" | "denied" | null>(null);
  const title = before ? "Edit client" : "New client";
  const removed = (before?.managers ?? []).filter(
    (manager) => !chosen.includes(manager.id),
  );

  function submit(event: FormEvent, close: () => void) {
    event.preventDefault();
    setProblem(null);
    setManagersError(null);
    const check = checkClientName(name);
    setNameError(
      check.status === "invalid" ? { message: check.error } : null,
    );
    if (check.status === "invalid") return;
    // Someone who has stopped being a Manager is no longer listed.
    const ids = chosen.filter((id) => choices.some((c) => c.id === id));
    void run(
      () =>
        before
          ? updateClient(viewer, before.id, name, ids)
          : createClient(viewer, name, ids),
      (result) => {
        if (result.status === "denied") return setProblem("denied");
        if (result.status === "gone") return setProblem("failed");
        if (result.status === "invalid") {
          return result.field === "name"
            ? setNameError({ message: result.error })
            : setManagersError(result.error);
        }
        close();
        onNotice(saved(result.client, !before));
      },
      () => setProblem("failed"),
    );
  }

  if (problem === "denied") {
    // What they may do has changed, so the page is loaded again.
    return (
      <Modal
        key="denied"
        title={title}
        busy={false}
        onClose={() => window.location.reload()}
      >
        {(close) => (
          <>
            <div className="alert alert-danger" role="alert">
              <strong>You cannot change clients.</strong> Only a workspace Admin
              can. Nothing was saved.
            </div>
            <div className="dfoot">
              <button
                className="btn btn-secondary"
                type="button"
                data-autofocus
                onClick={close}
              >
                Close
              </button>
            </div>
          </>
        )}
      </Modal>
    );
  }

  return (
    <Modal title={title} busy={busy} onClose={onClose}>
      {(close) => (
        <form noValidate onSubmit={(event) => submit(event, close)}>
          {problem === "failed" && !busy && (
            <div className="alert alert-danger" role="alert">
              <strong>
                {before
                  ? "We could not save your changes."
                  : "We could not create the client."}
              </strong>{" "}
              Please try again.
            </div>
          )}
          <NameField
            id="client-name"
            label="Client name"
            value={name}
            busy={busy}
            error={nameError}
            onChange={setName}
          />
          {choices.length === 0 ? (
            <p className="hint">
              There are no Managers yet. You can assign one later.{" "}
              <Link href="/people">Invite or change roles on People.</Link>
            </p>
          ) : (
            <fieldset
              className="roles"
              aria-describedby={managersError ? "managers-error" : undefined}
            >
              <legend>
                Managers <span className="opt">(optional)</span>
              </legend>
              {choices.map((choice) => {
                const on = chosen.includes(choice.id);
                return (
                  <label
                    className={on ? "choice on" : "choice"}
                    key={choice.id}
                  >
                    <input
                      type="checkbox"
                      checked={on}
                      disabled={busy}
                      onChange={() =>
                        setChosen(
                          on
                            ? chosen.filter((id) => id !== choice.id)
                            : [...chosen, choice.id],
                        )
                      }
                    />
                    <span>
                      {choice.name}
                      <span>{choice.email}</span>
                    </span>
                  </label>
                );
              })}
            </fieldset>
          )}
          {managersError && (
            <p className="error-text" id="managers-error" role="alert">
              {managersError}
            </p>
          )}
          {before && removed.length > 0 && (
            <div className="alert alert-warning" role="status">
              <strong>
                {listNames(removed.map((manager) => manager.name))} will lose
                access
              </strong>{" "}
              to {before.name}, its projects and its tasks, including tasks they
              own.
            </div>
          )}
          <div className="dfoot">
            <button
              className="btn btn-secondary"
              type="button"
              disabled={busy}
              onClick={close}
            >
              Cancel
            </button>
            <button className="btn btn-primary" type="submit" disabled={busy}>
              {busy ? (
                <Busy>{before ? "Saving..." : "Creating..."}</Busy>
              ) : before ? (
                "Save changes"
              ) : (
                "Create client"
              )}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}
