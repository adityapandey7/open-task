"use client";

// The comment thread and composer (S19). Comment text is only ever rendered as
// text. What the viewer may not read was never sent here.
import { useId, useRef, useState, type FormEvent } from "react";
import { flushSync } from "react-dom";
import {
  checkComment,
  COMMENTS_SHOWN,
  matchesName,
  mentionQuery,
  splitMentions,
} from "@/lib/task-activity";
import type { CommentPage, CommentView } from "@/server/work/comments";
import type { MentionCandidate, TaskPanels } from "@/server/work/task-panels";
import { Busy } from "../../../_components/ui";
import { Modal } from "../../people/modal";
import { useAction } from "../../people/use-action";
import { loadComments, postComment } from "./actions";
import { useEnded } from "./gate";

type Visibility = CommentView["visibility"];
/** `fresh`: posted from this screen just now. */
type Shown = CommentView & { fresh?: boolean };

export function CommentsLoading() {
  return (
    <>
      <h2>Comments</h2>
      <div aria-hidden="true">
        {["40%", "90%", "70%", "35%", "80%"].map((width) => (
          <span className="skel" key={width} style={{ width }} />
        ))}
      </div>
      <p className="muted" role="status">
        Loading comments...
      </p>
    </>
  );
}

interface Props {
  screen: string;
  taskKey: string;
  /** Null if they could not be loaded with the page. */
  initial: CommentPage | null;
  composer: TaskPanels["composer"];
  seesInternal: boolean;
  internalTask: boolean;
}

export function Comments({
  screen,
  taskKey,
  initial,
  composer,
  seesInternal,
  internalTask,
}: Props) {
  const [page, setPage] = useState<
    (CommentPage & { comments: Shown[] }) | null
  >(initial);
  // A newer render from the server replaces what is held here: this page can be
  // kept, state and all, while another is shown.
  const [rendered, setRendered] = useState(initial);
  if (initial !== rendered) {
    setRendered(initial);
    if (initial) setPage(initial);
  }
  const [loadFailed, setLoadFailed] = useState(false);
  const [posted, setPosted] = useState(false);
  const { busy, run } = useAction();

  function load(beforeId?: string) {
    setLoadFailed(false);
    void run(
      () => loadComments(screen, taskKey, beforeId),
      (result) => {
        // Access ended: the reloaded page will say what is left.
        if (result.status === "denied") return window.location.reload();
        setPage((shown) =>
          beforeId && shown
            ? {
                ...result.page,
                comments: [...result.page.comments, ...shown.comments],
              }
            : result.page,
        );
      },
      () => setLoadFailed(true),
    );
  }

  const failure = (
    <>
      <div className="alert alert-danger" role="alert">
        <strong>We could not load the comments.</strong>
      </div>
      <div className="actions">
        <button
          className="btn btn-secondary"
          type="button"
          disabled={busy}
          onClick={() => load(page?.comments[0]?.id)}
        >
          Try again
        </button>
      </div>
    </>
  );

  if (!page) {
    if (busy) return <CommentsLoading />;
    return (
      <>
        <h2>Comments</h2>
        {failure}
      </>
    );
  }

  const earlier = Math.min(page.earlier, COMMENTS_SHOWN);
  return (
    <>
      <h2>
        Comments <span className="count">{page.total}</span>
      </h2>
      {loadFailed && failure}
      {earlier > 0 && (
        <p>
          <button
            className="btn btn-secondary btn-small"
            type="button"
            disabled={busy}
            onClick={() => load(page.comments[0].id)}
          >
            {busy
              ? "Loading..."
              : `Show ${earlier} earlier ${earlier === 1 ? "comment" : "comments"}`}
          </button>
        </p>
      )}
      {page.comments.length === 0 ? (
        <p className="muted">No comments yet.</p>
      ) : (
        <ul className="thread">
          {page.comments.map((comment) => (
            <Comment key={comment.id} comment={comment} />
          ))}
        </ul>
      )}
      {seesInternal &&
        internalTask &&
        page.comments.some((comment) => comment.visibility === "SHARED") && (
          <p className="hint">
            This task is Internal, so clients cannot see its comments.
          </p>
        )}
      {posted && (
        <p className="ok" role="status">
          Comment posted.
        </p>
      )}
      {composer ? (
        <Composer
          screen={screen}
          taskKey={taskKey}
          composer={composer}
          onTyping={() => setPosted(false)}
          onPosted={(comment) => {
            setPosted(true);
            // From what is shown now: earlier comments may have loaded while
            // this one was being posted.
            setPage((shown) =>
              shown
                ? {
                    ...shown,
                    total: shown.total + 1,
                    comments: [...shown.comments, { ...comment, fresh: true }],
                  }
                : shown,
            );
          }}
        />
      ) : (
        <p className="hint">Only your team can add comments.</p>
      )}
    </>
  );
}

function Comment({ comment }: { comment: Shown }) {
  const shared = comment.visibility === "SHARED";
  return (
    <li className={shared ? "comment is-shared" : "comment"}>
      <div className="by">
        <strong>
          {comment.author}
          {comment.fresh && " (you)"}
          {comment.authorDeactivated && (
            <span className="flag"> (deactivated)</span>
          )}
        </strong>
        <span className="when">{comment.fresh ? "just now" : comment.at}</span>
        {comment.viaLink && <span className="badge plain">by link</span>}
        <span className={shared ? "badge shared" : "badge plain"}>
          {shared ? "Shared" : "Internal"}
        </span>
      </div>
      <p>
        {splitMentions(comment.body, comment.mentions).map((part, index) =>
          part.mention ? (
            <span className="mention" key={index}>
              {part.text}
            </span>
          ) : (
            part.text
          ),
        )}
      </p>
    </li>
  );
}

function Composer({
  screen,
  taskKey,
  composer,
  onTyping,
  onPosted,
}: {
  screen: string;
  taskKey: string;
  composer: NonNullable<TaskPanels["composer"]>;
  onTyping: () => void;
  onPosted: (comment: CommentView) => void;
}) {
  const [body, setBody] = useState("");
  const [wanted, setWanted] = useState<Visibility>("INTERNAL");
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [caret, setCaret] = useState(0);
  const [active, setActive] = useState(0);
  const [closed, setClosed] = useState(true);
  const [picked, setPicked] = useState<MentionCandidate[]>([]);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const { busy, run } = useAction();
  const ended = useEnded();
  const id = useId();
  const { sharedAllowed, client, candidates } = composer;
  const visibility: Visibility = sharedAllowed ? wanted : "INTERNAL";
  const shared = visibility === "SHARED";

  const typing = closed ? null : mentionQuery(body, caret);
  const offered = typing
    ? candidates.filter(
        (person) =>
          (shared || person.internal) &&
          matchesName(person.name, typing.query),
      )
    : [];
  // Once a space follows with no match, the person has carried on writing.
  const noMatch =
    typing && offered.length === 0 && /^\S+$/.test(typing.query)
      ? typing.query
      : null;
  const current = Math.min(active, offered.length - 1);

  function choose(person: MentionCandidate) {
    if (!typing) return;
    const before = `${body.slice(0, typing.start)}@${person.name} `;
    // Drawn at once, so that the caret is in place before the next key: moved a
    // moment later, it would split what is typed on.
    flushSync(() => {
      setBody(before + body.slice(caret));
      setPicked((all) => [...all.filter((p) => p.id !== person.id), person]);
      setClosed(true);
    });
    textarea.current?.focus();
    textarea.current?.setSelectionRange(before.length, before.length);
  }

  const named = () =>
    picked.filter((person) => body.includes(`@${person.name}`));

  function post() {
    setError(null);
    setClosed(true);
    const mentions = named();
    void run(
      () =>
        postComment(screen, taskKey, {
          body,
          visibility,
          mentions: mentions.map((person) => person.id),
        }),
      (result) => {
        if (result.status === "denied" || result.status === "not-allowed") {
          return ended("comment");
        }
        if (result.status === "invalid") return setError(result.error);
        if (result.status === "mention") {
          const who = mentions.find((person) => person.id === result.id)?.name;
          return setError(
            `${who} cannot see this comment. Remove the mention, or choose who can see it again.`,
          );
        }
        setBody("");
        setPicked([]);
        setWanted("INTERNAL");
        onPosted(result.comment);
      },
      () => setError("We could not post your comment. Please try again."),
    );
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const checked = checkComment(body);
    if (checked.status === "invalid") return setError(checked.error);
    if (shared) return setConfirming(true);
    post();
  }

  const option = (value: Visibility, label: string, note: string) => (
    <label className={visibility === value ? "choice on" : "choice"}>
      <input
        type="radio"
        name={`${id}-visibility`}
        checked={visibility === value}
        disabled={busy || (value === "SHARED" && !sharedAllowed)}
        onChange={() => {
          setWanted(value);
          setClosed(true);
          setError(null);
        }}
      />
      <span>
        {label}
        <span>{note}</span>
      </span>
    </label>
  );

  return (
    <form className="composer" noValidate onSubmit={submit}>
      <label htmlFor={id}>Add a comment</label>
      <textarea
        id={id}
        ref={textarea}
        placeholder="Type @ to mention someone"
        value={body}
        disabled={busy}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        aria-controls={offered.length > 0 ? `${id}-people` : undefined}
        aria-activedescendant={
          offered.length > 0 ? `${id}-${current}` : undefined
        }
        onChange={(event) => {
          setBody(event.target.value);
          setCaret(event.target.selectionStart);
          setClosed(false);
          setActive(0);
          setError(null);
          onTyping();
        }}
        onSelect={(event) => setCaret(event.currentTarget.selectionStart)}
        // Not closed on blur: that would move the radios from under a click.
        onKeyDown={(event) => {
          if (offered.length === 0) return;
          const step =
            event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
          if (step) {
            event.preventDefault();
            setActive((current + step + offered.length) % offered.length);
          } else if (event.key === "Enter" || event.key === "Tab") {
            event.preventDefault();
            choose(offered[current]);
          } else if (event.key === "Escape") {
            setClosed(true);
          }
        }}
      />
      {offered.length > 0 && (
        <div className="listbox">
          <ul id={`${id}-people`} role="listbox" aria-label="People to mention">
            {offered.map((person, index) => (
              <li
                key={person.id}
                id={`${id}-${index}`}
                role="option"
                aria-selected={index === current}
                className={index === current ? "sel" : undefined}
                // Keeps focus in the box.
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => choose(person)}
              >
                {person.label}
              </li>
            ))}
          </ul>
        </div>
      )}
      {noMatch !== null && (
        <div className="listbox" role="status">
          <p>No one who can see this matches &quot;{noMatch}&quot;.</p>
        </div>
      )}
      {error && (
        <p className="error-text" role="alert" id={`${id}-error`}>
          {error}
        </p>
      )}
      <fieldset className="vis">
        <legend>Who can see it</legend>
        {option("INTERNAL", "Internal", "Your team only.")}
        {option(
          "SHARED",
          "Shared",
          sharedAllowed
            ? `Also visible to ${client} and to Guests on this task.`
            : "Not available: this task is Internal.",
        )}
      </fieldset>
      <div className="formfoot">
        <button className="btn btn-primary" type="submit" disabled={busy}>
          {busy ? (
            <Busy>Posting...</Busy>
          ) : shared ? (
            "Post shared comment"
          ) : (
            "Post comment"
          )}
        </button>
      </div>
      {confirming && (
        <Modal
          title="Post a shared comment?"
          busy={false}
          onClose={() => setConfirming(false)}
        >
          {(close) => (
            <>
              <p>
                People at <strong>{client}</strong> and Guests on this task will
                be able to read it. It cannot be edited or deleted.
              </p>
              <div className="dfoot">
                <button
                  className="btn btn-secondary"
                  type="button"
                  data-autofocus
                  onClick={close}
                >
                  Cancel
                </button>
                <button
                  className="btn btn-primary"
                  type="button"
                  onClick={() => {
                    close();
                    post();
                  }}
                >
                  Post shared comment
                </button>
              </div>
            </>
          )}
        </Modal>
      )}
    </form>
  );
}
