"use client";

// When a panel finds that access has ended, its message replaces the page.
import { createContext, useContext, useState, type ReactNode } from "react";

export type Ended = "edit" | "comment" | "attach" | "remove";

const REFUSED = {
  edit: ["That change was not saved.", "edit this task"],
  attach: ["Nothing was attached.", "change this deliverable"],
  remove: ["Nothing was removed.", "change this deliverable"],
};

const Gate = createContext<(ended: Ended) => void>(() => {});

export const useEnded = () => useContext(Gate);

export function TaskGate({ children }: { children: ReactNode }) {
  const [ended, setEnded] = useState<Ended | null>(null);
  return (
    <Gate value={setEnded}>
      {ended === null ? (
        children
      ) : ended !== "comment" ? (
        <>
          <div className="alert alert-danger" role="alert">
            <strong>{REFUSED[ended][0]}</strong>{" "}
            {ended === "edit" ? "You no longer have" : "You do not have"}{" "}
            permission to {REFUSED[ended][1]}.
          </div>
          <div className="actions">
            <button
              className="btn btn-secondary"
              type="button"
              onClick={() => window.location.reload()}
            >
              Reload
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="alert alert-danger" role="alert">
            <strong>Your comment was not posted.</strong> You no longer have
            access to this task.
          </div>
          <div className="actions">
            {/* A full load: nothing kept from before is shown again. */}
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
            <a className="btn btn-primary" href="/tasks">
              Go to Tasks
            </a>
          </div>
        </>
      )}
    </Gate>
  );
}
