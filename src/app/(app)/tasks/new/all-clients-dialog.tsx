"use client";

// Confirming one task for each client (S24 mockup). Nothing is created until
// the list shown here is confirmed.
import { useState } from "react";
import { taskCount } from "@/lib/status";
import type { TaskErrors, TaskInput } from "@/lib/task";
import { Busy } from "../../../_components/ui";
import { Modal } from "../../people/modal";
import { useAction } from "../../people/use-action";
import { createForAllClients } from "../actions";

export function AllClientsDialog({
  viewerId,
  values,
  clients,
  requestId,
  onCreated,
  onInvalid,
  onDenied,
  onClose,
}: {
  viewerId: string;
  values: TaskInput;
  clients: { id: string; name: string }[];
  /** The same for every retry, so that nothing is created twice. */
  requestId: string;
  onCreated: () => void;
  onInvalid: (errors: TaskErrors) => void;
  onDenied: () => void;
  onClose: () => void;
}) {
  const { busy: saving, run } = useAction();
  // What the person is looking at, and so what they confirm.
  const [shown, setShown] = useState(clients);
  const [problem, setProblem] = useState<"changed" | "failed" | null>(null);
  const [created, setCreated] = useState(false);
  const busy = saving || created;
  const count = taskCount(shown.length);

  function create() {
    setProblem(null);
    void run(
      () =>
        createForAllClients(
          viewerId,
          values,
          shown.map((client) => client.id),
          requestId,
        ),
      (result) => {
        if (result.status === "denied") return onDenied();
        if (result.status === "invalid") return onInvalid(result.errors);
        if (result.status === "changed") {
          setShown(result.clients);
          return setProblem("changed");
        }
        setCreated(true);
        onCreated();
      },
      () => setProblem("failed"),
    );
  }

  return (
    <Modal title={`Create ${count}?`} busy={busy} onClose={onClose}>
      {(close) => (
        <>
          {problem === "changed" && !busy && (
            <div className="alert alert-warning" role="status">
              <strong>Your client list changed.</strong> Check it and confirm
              again.
            </div>
          )}
          {problem === "failed" && !busy && (
            <div className="alert alert-danger" role="alert">
              <strong>No tasks were created.</strong> Please try again.
            </div>
          )}
          <p>
            <strong>{values.title.trim()}</strong>, one separate Internal task
            for each of:
          </p>
          <ul className="names">
            {shown.map((client) => (
              <li key={client.id}>{client.name}</li>
            ))}
          </ul>
          <p>Editing one will not change the others. Tasks cannot be deleted.</p>
          <div className="dfoot">
            <button
              className="btn btn-secondary"
              type="button"
              data-autofocus
              disabled={busy}
              onClick={close}
            >
              Cancel
            </button>
            <button
              className="btn btn-primary"
              type="button"
              disabled={busy}
              onClick={create}
            >
              {busy ? <Busy>{`Creating ${count}...`}</Busy> : `Create ${count}`}
            </button>
          </div>
        </>
      )}
    </Modal>
  );
}
