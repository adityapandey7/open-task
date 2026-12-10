"use client";

import { useState, type FormEvent } from "react";
import { checkProjectName } from "@/lib/client-work";
import { Busy } from "../../../_components/ui";
import { Modal } from "../../people/modal";
import type { Notice } from "../../people/notice";
import { loadAfresh, useAction } from "../../people/use-action";
import { addProject } from "../actions";
import { NameField } from "../name-field";

export function ProjectDialog({
  viewer,
  client,
  onNotice,
  onClose,
}: {
  viewer: string;
  client: { id: string; name: string };
  onNotice: (notice: Notice) => void;
  onClose: () => void;
}) {
  const { busy, run } = useAction();
  const [name, setName] = useState("");
  const [error, setError] = useState<{ message: string } | null>(null);
  const [problem, setProblem] = useState<"failed" | "denied" | null>(null);

  function submit(event: FormEvent, close: () => void) {
    event.preventDefault();
    setProblem(null);
    const check = checkProjectName(name);
    setError(check.status === "invalid" ? { message: check.error } : null);
    if (check.status === "invalid") return;
    void run(
      () => addProject(viewer, client.id, name),
      (result) => {
        if (result.status === "denied") return setProblem("denied");
        if (result.status === "invalid") {
          return setError({ message: result.error });
        }
        close();
        onNotice({
          tone: "info",
          title: `${result.name} added`,
          text: `to ${result.clientName}.`,
        });
      },
      () => setProblem("failed"),
    );
  }

  if (problem === "denied") {
    // The client may no longer be theirs, so there is no staying here.
    return (
      <Modal
        key="denied"
        title="Add project"
        busy={false}
        onClose={() => loadAfresh("/clients")}
      >
        {(close) => (
          <>
            <div className="alert alert-danger" role="alert">
              <strong>You can no longer add projects here.</strong> You may have
              been removed from this client.
            </div>
            <div className="dfoot">
              <button
                className="btn btn-secondary"
                type="button"
                data-autofocus
                onClick={close}
              >
                Go to Clients
              </button>
            </div>
          </>
        )}
      </Modal>
    );
  }

  return (
    <Modal title="Add project" busy={busy} onClose={onClose}>
      {(close) => (
        <form noValidate onSubmit={(event) => submit(event, close)}>
          {problem === "failed" && !busy && (
            <div className="alert alert-danger" role="alert">
              <strong>We could not add the project.</strong> Please try again.
            </div>
          )}
          <p>
            For <strong>{client.name}</strong>.
          </p>
          <NameField
            id="project-name"
            label="Project name"
            value={name}
            busy={busy}
            error={error}
            onChange={setName}
          />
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
              {busy ? <Busy>Adding...</Busy> : "Add project"}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}
