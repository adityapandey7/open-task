"use client";

// The shared comment thread and composer (S33 mockup). Comment text is only
// ever rendered as text. Every comment a client posts is Shared.
import { useId, useState, type FormEvent } from "react";
import { checkPortalComment } from "@/lib/portal";
import { COMMENTS_SHOWN } from "@/lib/task-activity";
import { useAction } from "@/app/(app)/people/use-action";
import { Busy } from "@/app/_components/ui";
import type { PortalCommentPage } from "@/server/portal/read";
import type { PortalComment } from "@/server/portal/serialise";
import { loadComments, postComment } from "./actions";

/** What is shown: the comments held so far, and how many there are in all. */
interface Shown {
  comments: PortalComment[];
  total: number;
  /** How many are older than the first one here. */
  earlier: number;
}

const held = (page: PortalCommentPage): Shown => ({
  comments: page.comments,
  earlier: page.earlier,
  total: page.comments.length + page.earlier,
});

interface Props {
  screen: string;
  taskKey: string;
  /** The team's name, and the viewer's own company. */
  workspaceName: string;
  companyName: string;
  /** Null if they could not be loaded with the page. */
  initial: PortalCommentPage | null;
}

export function Comments({
  screen,
  taskKey,
  workspaceName,
  companyName,
  initial,
}: Props) {
  const [page, setPage] = useState<Shown | null>(initial && held(initial));
  const [rendered, setRendered] = useState(initial);
  if (initial !== rendered) {
    setRendered(initial);
    if (initial) setPage(held(initial));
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
                ...shown,
                earlier: result.page.earlier,
                comments: [...result.page.comments, ...shown.comments],
              }
            : held(result.page),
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
    return (
      <section className="panel col1" aria-label="Comments">
        <h2>Comments</h2>
        {failure}
      </section>
    );
  }

  const earlier = Math.min(page.earlier, COMMENTS_SHOWN);
  return (
    <section className="panel col1" aria-label="Comments">
      {posted && (
        <div className="alert alert-info" role="status">
          <strong>Comment posted.</strong> {workspaceName} can see it.
        </div>
      )}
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
        <p className="muted">No comments yet. Be the first to add one.</p>
      ) : (
        <ol className="thread">
          {page.comments.map((comment) => (
            <li
              key={comment.id}
              className={comment.mine ? "comment mine" : "comment"}
            >
              <div className="by">
                <strong>{comment.author}</strong>
                {comment.mine ? (
                  <span className="badge plain">You</span>
                ) : comment.side === "team" ? (
                  <span className="badge">{workspaceName}</span>
                ) : (
                  <span className="badge plain">{companyName}</span>
                )}
                {comment.byLink && <span className="badge plain">by link</span>}
                <span className="when">{comment.at}</span>
              </div>
              <p>{comment.body}</p>
            </li>
          ))}
        </ol>
      )}
      <Composer
        screen={screen}
        taskKey={taskKey}
        workspaceName={workspaceName}
        onTyping={() => setPosted(false)}
        onPosted={(comment) => {
          setPosted(true);
          setPage((shown) =>
            shown && {
              ...shown,
              total: shown.total + 1,
              comments: [...shown.comments, comment],
            },
          );
        }}
      />
    </section>
  );
}

function Composer({
  screen,
  taskKey,
  workspaceName,
  onTyping,
  onPosted,
}: {
  screen: string;
  taskKey: string;
  workspaceName: string;
  onTyping: () => void;
  onPosted: (comment: PortalComment) => void;
}) {
  const [body, setBody] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const { busy, run } = useAction();
  const id = useId();

  function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setFailed(false);
    const checked = checkPortalComment(body);
    if (checked.status === "invalid") return setError(checked.error);
    setError(null);
    void run(
      () => postComment(screen, taskKey, { body }),
      (result) => {
        // The task is not shared with them any more.
        if (result.status === "denied") return window.location.reload();
        if (result.status === "invalid") return setError(result.error);
        setBody("");
        onPosted(result.comment);
      },
      () => setFailed(true),
    );
  }

  return (
    <form
      className="composer"
      aria-label="Add a comment"
      noValidate
      onSubmit={submit}
    >
      <label htmlFor={id}>Add a comment</label>
      <textarea
        id={id}
        name="body"
        rows={3}
        placeholder="Write your comment"
        value={body}
        readOnly={busy}
        aria-busy={busy || undefined}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error ${id}-hint` : `${id}-hint`}
        onChange={(event) => {
          setBody(event.target.value);
          setError(null);
          setFailed(false);
          onTyping();
        }}
      />
      {error && (
        <p className="error-text" id={`${id}-error`}>
          {error}
        </p>
      )}
      <p className="hint" id={`${id}-hint`}>
        Plain text only. {workspaceName} and your colleagues can read it. You
        cannot edit or delete a comment after posting.
      </p>
      {failed && (
        <div className="alert alert-danger" role="alert">
          <strong>We could not post your comment.</strong> Your text is still
          here. Try again.
        </div>
      )}
      <div className="formfoot">
        <button
          className="btn btn-primary"
          type="submit"
          disabled={busy}
          aria-disabled={busy || undefined}
        >
          {busy ? <Busy>Posting...</Busy> : "Post comment"}
        </button>
        {busy && (
          <span className="sr" role="status">
            Posting your comment
          </span>
        )}
      </div>
    </form>
  );
}
