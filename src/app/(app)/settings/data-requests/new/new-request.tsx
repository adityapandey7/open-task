"use client";

// Start a personal data request (E11 S93 mockup states 3, 4, 5, 6, 11, 12 and
// 13): choose the person and the kind, see what an erasure would change (or why
// it is refused), and carry on. An access copy starts a job and opens its page;
// an erasure asks for the person's typed email first and then runs as one step.
// The server checks everything again, so a stale page cannot get past a refusal.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  choiceLabel,
  choiceMatches,
  type SubjectChoice,
} from "@/lib/data-requests";
import {
  eraseAction,
  previewErasureAction,
  startAccessAction,
} from "../actions";
import { ErasureDialog } from "../erasure-dialog";
import { Alert, PATHS, Spinner } from "../parts";

type Kind = "ACCESS" | "ERASURE";
type Preview =
  | { status: "idle" }
  | { status: "loading" }
  | {
      status: "ok";
      counts: {
        comments: number;
        descriptions: number;
        notifications: number;
        sessions: number;
        tasks: number;
        history: number;
      };
    }
  | { status: "failed" };

const plural = (n: number, one: string, many = `${one}s`) =>
  `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

const MAX_SHOWN = 8;

export function NewRequest({
  screen,
  workspaceName,
  choices,
}: {
  screen: string;
  workspaceName: string;
  choices: SubjectChoice[];
}) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<SubjectChoice | null>(null);
  const [listOpen, setListOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [kind, setKind] = useState<Kind | null>(null);
  const [answered, setAnswered] = useState<{ key: string; result: Preview } | null>(null);
  // What the server said that the page did not know: a refusal, or a person who is gone.
  const [refusal, setRefusal] = useState<null | "self" | "last-admin">(null);
  const [problem, setProblem] = useState<null | "not-found" | "failed" | "denied" | "signed-out" | "already">(
    null,
  );
  const [starting, setStarting] = useState(false);
  const [asking, setAsking] = useState(false);
  const [erasing, setErasing] = useState(false);
  const [dialogProblem, setDialogProblem] = useState<string | null>(null);
  const fieldId = useId();
  const listId = useId();
  const hintId = useId();
  const errorId = useId();
  const input = useRef<HTMLInputElement>(null);
  const opener = useRef<HTMLButtonElement>(null);

  const found = useMemo(
    () => choices.filter((choice) => choiceMatches(choice, query)).slice(0, MAX_SHOWN),
    [choices, query],
  );

  const refused = selected && kind === "ERASURE" ? (refusal ?? selected.erasable) : null;

  // What an erasure would change: asked of the server when both choices are made.
  const previewKey = selected && kind === "ERASURE" && !selected.erasable ? selected.value : null;
  const preview: Preview = !previewKey
    ? { status: "idle" }
    : answered?.key === previewKey
      ? answered.result
      : { status: "loading" };
  useEffect(() => {
    if (!previewKey) return;
    let current = true;
    previewErasureAction(screen, previewKey)
      .then((answer) => {
        if (!current) return;
        if (answer.status === "ok") {
          setAnswered({ key: previewKey, result: { status: "ok", counts: answer.counts } });
        } else if (answer.status === "self" || answer.status === "last-admin") {
          setRefusal(answer.status);
        } else if (answer.status === "not-found") {
          setSelected(null);
          setQuery("");
          setProblem("not-found");
        } else if (answer.status === "stale-screen") window.location.reload();
        else setAnswered({ key: previewKey, result: { status: "failed" } });
      })
      .catch(() => current && setAnswered({ key: previewKey, result: { status: "failed" } }));
    return () => {
      current = false;
    };
  }, [previewKey, screen]);

  function choose(choice: SubjectChoice) {
    setSelected(choice);
    setQuery(choiceLabel(choice));
    setListOpen(false);
    setRefusal(null);
    setProblem(null);
  }

  function type(text: string) {
    setQuery(text);
    setSelected(null);
    setRefusal(null);
    setListOpen(true);
    setActive(0);
  }

  function fail(status: string): boolean {
    switch (status) {
      case "stale-screen":
        window.location.reload();
        return true;
      case "not-found":
        setSelected(null);
        setQuery("");
        setProblem(status);
        return true;
      case "signed-out":
      case "denied":
      case "already":
        setProblem(status);
        return true;
      default:
        return false;
    }
  }

  async function startAccess() {
    if (!selected || starting) return;
    setStarting(true);
    setProblem(null);
    try {
      const answer = await startAccessAction(screen, selected.value);
      if (answer.status === "ok") {
        router.push(`/settings/data-requests/${answer.id}`);
        return;
      }
      if (!fail(answer.status)) setProblem("failed");
    } catch {
      setProblem("failed");
    } finally {
      setStarting(false);
    }
  }

  async function erase(typed: string) {
    if (!selected || erasing) return;
    setErasing(true);
    setDialogProblem(null);
    try {
      const answer = await eraseAction(screen, selected.value, typed);
      switch (answer.status) {
        case "ok":
        case "failed":
          // Done, or stopped with nothing changed: the request's own page says which.
          if ("id" in answer) {
            // This page stays mounted, hidden, behind the next one: close the modal first.
            setAsking(false);
            router.push(`/settings/data-requests/${answer.id}`);
            return;
          }
          setDialogProblem("We could not erase this person. Nothing was changed. Try again.");
          return;
        case "email-mismatch":
          setDialogProblem("That is not their email. Nothing was changed.");
          return;
        case "self":
        case "last-admin":
          setRefusal(answer.status);
          setAsking(false);
          return;
        case "busy":
          setDialogProblem("Another request is being added. Try again in a moment.");
          return;
        default:
          setAsking(false);
          if (!fail(answer.status)) setProblem("failed");
      }
    } catch {
      setDialogProblem("We could not erase this person. Nothing was changed. Try again.");
    } finally {
      setErasing(false);
    }
  }

  const ready = selected !== null && kind !== null;
  const name = selected?.name?.trim() || selected?.email || "";
  const why = !selected && !kind
    ? "Choose a person and a request type."
    : !selected
      ? "Choose a person."
      : "Choose a request type.";

  const statusText = starting
    ? "Starting the access copy..."
    : refused === "last-admin"
      ? `${name} is the last active Admin and cannot be erased.`
      : refused === "self"
        ? "You cannot erase your own account."
        : problem === "not-found"
          ? "That person could not be found. No request was made."
          : preview.status === "loading"
            ? "Checking what an erasure would change..."
            : "";

  return (
    <div className="xp dr">
      <p className="xp-crumb">
        <Link href="/settings/data-requests">&larr; Personal data requests</Link>
      </p>
      <h1>New personal data request</h1>
      <p className="xp-lead">Record who is asking and what they asked for.</p>

      {problem === "not-found" && (
        <Alert tone="danger" icon={PATHS.warn} role="alert">
          <p>
            <strong>We could not find that person in {workspaceName}.</strong>
          </p>
          <p>
            They may have been removed, or the page is out of date. No request was made.
            Search for the person again.
          </p>
        </Alert>
      )}
      {problem === "already" && (
        <Alert tone="info" icon={PATHS.info} role="alert">
          <p>
            <strong>This person was erased already.</strong>
          </p>
          <p>Nothing more was done. The request list shows when it was run.</p>
        </Alert>
      )}
      {problem === "denied" && (
        <Alert tone="danger" icon={PATHS.warn} role="alert">
          <p>
            <strong>You can no longer handle personal data requests.</strong>
          </p>
          <p>Nothing was requested. Ask another Admin.</p>
        </Alert>
      )}
      {problem === "signed-out" && (
        <Alert tone="danger" icon={PATHS.warn} role="alert">
          <p>
            <strong>You have been signed out.</strong>
          </p>
          <p>Nothing was requested. Sign in again and try again.</p>
        </Alert>
      )}
      {problem === "failed" && (
        <Alert tone="danger" icon={PATHS.warn} role="alert">
          <p>
            <strong>We could not start the request.</strong>
          </p>
          <p>Nothing was requested. Check your connection and try again.</p>
        </Alert>
      )}

      <form
        className="xp-card"
        aria-label="New request"
        onSubmit={(event) => event.preventDefault()}
        aria-busy={starting || undefined}
      >
        <div className="dr-field">
          <label htmlFor={fieldId}>Person</label>
          {!selected && problem !== "not-found" && (
            <p id={hintId} className="dr-hint">
              Search by name or email. Only people in {workspaceName} are listed.
            </p>
          )}
          <div className="dr-combo">
            <input
              ref={input}
              id={fieldId}
              role="combobox"
              aria-expanded={listOpen}
              aria-controls={listId}
              aria-autocomplete="list"
              aria-activedescendant={listOpen && found[active] ? `${listId}-${active}` : undefined}
              aria-describedby={problem === "not-found" ? errorId : !selected ? hintId : undefined}
              aria-invalid={problem === "not-found" || undefined}
              autoComplete="off"
              placeholder="Start typing a name or email"
              value={query}
              onChange={(event) => type(event.target.value)}
              onFocus={() => !selected && setListOpen(true)}
              onBlur={() => setListOpen(false)}
              onKeyDown={(event) => {
                if (event.key === "ArrowDown") {
                  event.preventDefault();
                  setListOpen(true);
                  setActive((index) => Math.min(index + 1, Math.max(found.length - 1, 0)));
                } else if (event.key === "ArrowUp") {
                  event.preventDefault();
                  setActive((index) => Math.max(index - 1, 0));
                } else if (event.key === "Enter" && listOpen && found[active]) {
                  event.preventDefault();
                  choose(found[active]);
                } else if (event.key === "Escape") {
                  setListOpen(false);
                }
              }}
            />
            {listOpen && (
              <ul id={listId} role="listbox" aria-label="People" className="dr-list">
                {found.length === 0 && (
                  <li className="dr-none-found" role="presentation">
                    No one matches. Only people in {workspaceName} are listed.
                  </li>
                )}
                {found.map((choice, index) => (
                  <li
                    key={choice.value}
                    id={`${listId}-${index}`}
                    role="option"
                    aria-selected={index === active}
                    className={index === active ? "on" : undefined}
                    onMouseDown={(event) => {
                      event.preventDefault();
                      choose(choice);
                    }}
                  >
                    <span className="dr-who">{choiceLabel(choice)}</span>
                    <span className="dr-role">{choice.roleText}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          {problem === "not-found" && (
            <p id={errorId} className="dr-err">
              Choose a person from the list.
            </p>
          )}
        </div>

        <fieldset className="dr-field">
          <legend>What did they ask for?</legend>
          {(
            [
              ["ACCESS", "Access copy", "Everything the workspace holds about them, as a zip they can be sent."],
              ["ERASURE", "Erasure", "Remove or anonymise their personal data. This cannot be undone."],
            ] as const
          ).map(([value, label, text]) => (
            <div key={value} className={kind === value ? "dr-opt on" : "dr-opt"}>
              <input
                type="radio"
                name="kind"
                id={`${fieldId}-${value}`}
                checked={kind === value}
                aria-describedby={
                  value === "ERASURE" && refused ? `${fieldId}-refusal` : undefined
                }
                onChange={() => setKind(value)}
              />
              <div>
                <label htmlFor={`${fieldId}-${value}`}>{label}</label>
                <p>{text}</p>
              </div>
            </div>
          ))}
        </fieldset>

        {kind === "ERASURE" && selected && refused === "last-admin" && (
          <Alert tone="danger" icon={PATHS.warn} role="alert" id={`${fieldId}-refusal`}>
            <p>
              <strong>{name} is the last active Admin and cannot be erased.</strong>
            </p>
            <p>
              A workspace must always have an Admin. Make another member an Admin in
              Members, then try again. You can still make an access copy for them.
            </p>
          </Alert>
        )}
        {kind === "ERASURE" && selected && refused === "self" && (
          <Alert tone="danger" icon={PATHS.warn} role="alert" id={`${fieldId}-refusal`}>
            <p>
              <strong>You cannot erase your own account.</strong>
            </p>
            <p>
              Ask another Admin to run this request. You can still make an access copy for
              yourself.
            </p>
          </Alert>
        )}
        {kind === "ERASURE" && selected && !refused && preview.status === "ok" && (
          <Alert tone="warning" icon={PATHS.warn} role="note">
            <p>
              <strong>
                What this would change for {name} ({selected.roleText})
              </strong>
            </p>
            <p>
              Name, email and phone anonymised.{" "}
              {plural(preview.counts.comments, "comment")} and{" "}
              {plural(preview.counts.descriptions, "task description")} they wrote
              redacted. {plural(preview.counts.notifications, "notification")} and{" "}
              {plural(preview.counts.sessions, "sign-in session")} deleted. They are
              signed out and can no longer sign in.{" "}
              {plural(preview.counts.tasks, "task")} and{" "}
              {plural(preview.counts.history, "history entry", "history entries")} stay,
              showing &quot;Erased person&quot;.
            </p>
          </Alert>
        )}
        {kind === "ERASURE" && selected && !refused && preview.status === "failed" && (
          <Alert tone="danger" icon={PATHS.warn} role="alert">
            <p>
              <strong>We could not check what an erasure would change.</strong>
            </p>
            <p>Nothing was changed. Choose the person again, or reload the page.</p>
          </Alert>
        )}

        <div className="xp-acts">
          {kind === "ERASURE" && selected ? (
            <button
              ref={opener}
              type="button"
              className="btn btn-danger"
              aria-disabled={!!refused || preview.status !== "ok" || undefined}
              onClick={() => {
                if (!refused && preview.status === "ok") {
                  setDialogProblem(null);
                  setAsking(true);
                }
              }}
            >
              Continue to erasure
            </button>
          ) : (
            <button
              type="button"
              className={starting ? "btn btn-primary xp-busy" : "btn btn-primary"}
              aria-disabled={!ready || starting || undefined}
              aria-describedby={
                ready ? undefined : problem === "not-found" ? errorId : `${fieldId}-why`
              }
              onClick={() => ready && void startAccess()}
            >
              {starting ? (
                <>
                  <Spinner />
                  Starting...
                </>
              ) : (
                "Continue"
              )}
            </button>
          )}
          <Link className="btn btn-secondary" href="/settings/data-requests">
            Cancel
          </Link>
          {!ready && problem !== "not-found" && (
            <span id={`${fieldId}-why`} className="xp-muted xp-small">
              {why}
            </span>
          )}
        </div>
        <p className="xp-status" role="status" aria-live="polite">
          {statusText}
        </p>
      </form>

      {selected && (
        <ErasureDialog
          open={asking}
          person={name}
          email={selected.email}
          busy={erasing}
          problem={dialogProblem}
          onCancel={() => {
            if (!erasing) {
              setAsking(false);
              opener.current?.focus();
            }
          }}
          onConfirm={(typed) => void erase(typed)}
        />
      )}
    </div>
  );
}
