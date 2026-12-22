"use client";

// The workspace's tags (S107 mockup). The server checks that a tag is unused.
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { taskCount } from "@/lib/status";
import { nowUsed } from "@/lib/task-activity";
import type { TagUse } from "@/server/work/tag-settings";
import { NoticeBanner } from "../../_components/notice-banner";
import { useLostFocus } from "../../_components/use-lost-focus";
import { useDialog } from "../../clients/use-dialog";
import { Alert, Blocked, Confirm } from "../../people/dialogs";
import type { Notice } from "../../people/notice";
import { loadAfresh, useAction } from "../../people/use-action";
import { removeTag } from "./actions";

function List({
  title,
  tags,
  children,
}: {
  title: string;
  tags: TagUse[];
  /** What stands beside each tag. */
  children: (tag: TagUse) => ReactNode;
}) {
  if (tags.length === 0) return null;
  return (
    <section className="plist">
      <h2>
        {title} <span className="count">{tags.length}</span>
      </h2>
      <ul>
        {tags.map((tag) => (
          <li className="row tagrow" key={tag.id}>
            <div>
              <span className="chip ro">{tag.name}</span>
            </div>
            {children(tag)}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function TagsView({ viewer, tags }: { viewer: string; tags: TagUse[] }) {
  // The tag as it was when Remove was pressed: it may leave the list meanwhile.
  const { notice, open, show, onNotice, onClose } = useDialog<TagUse>();
  const remember = useLostFocus();

  return (
    <>
      <NoticeBanner notice={notice} />
      <p className="crumb">
        <Link href="/settings">Settings</Link>
      </p>
      <div className="phead">
        <div>
          <h1>Tags</h1>
          {tags.length > 0 && (
            <p>
              Tags are added on tasks. You can remove a tag here when no task
              uses it.
            </p>
          )}
        </div>
      </div>

      <List title="Not used" tags={tags.filter((tag) => tag.tasks === 0)}>
        {(tag) => (
          <button
            className="btn btn-secondary btn-small"
            type="button"
            aria-label={`Remove ${tag.name}`}
            onClick={() => {
              remember();
              show(tag);
            }}
          >
            Remove
          </button>
        )}
      </List>
      <List title="In use" tags={tags.filter((tag) => tag.tasks > 0)}>
        {(tag) => <span className="meta">{taskCount(tag.tasks)}</span>}
      </List>

      {tags.length === 0 && (
        <div className="empty">
          <h2>No tags yet</h2>
          <p>
            Open a task and use Add a tag. The tags you make there are listed
            here.
          </p>
        </div>
      )}

      {open && (
        <RemoveDialog
          viewer={viewer}
          tag={open}
          onNotice={onNotice}
          onClose={onClose}
        />
      )}
    </>
  );
}

function RemoveDialog({
  viewer,
  tag,
  onNotice,
  onClose,
}: {
  viewer: string;
  tag: TagUse;
  onNotice: (notice: Notice) => void;
  onClose: () => void;
}) {
  const { busy, run } = useAction();
  const [problem, setProblem] = useState<
    "failed" | "denied" | { tasks: number } | null
  >(null);
  const title = `Remove "${tag.name}"?`;

  if (problem === "denied") {
    return (
      <Blocked title={title} onClose={() => loadAfresh("/settings/tags")}>
        <Alert title="You cannot remove tags.">
          Only a workspace Admin can. Nothing was changed.
        </Alert>
      </Blocked>
    );
  }
  if (problem && problem !== "failed") {
    return (
      <Blocked title={title} onClose={onClose}>
        <Alert title="Nothing changed.">
          {nowUsed(tag.name, problem.tasks)}
        </Alert>
      </Blocked>
    );
  }

  return (
    <Confirm
      title={title}
      busy={busy}
      onClose={onClose}
      action="Remove"
      working="Removing..."
      danger
      onConfirm={(close) => {
        setProblem(null);
        void run(
          () => removeTag(viewer, tag.id),
          (result) => {
            if (result.status === "denied") return setProblem("denied");
            if (result.status === "used") {
              return setProblem({ tasks: result.tasks });
            }
            close();
            onNotice({ tone: "info", title: `${tag.name} removed.` });
          },
          () => setProblem("failed"),
        );
      }}
    >
      {problem === "failed" && !busy && (
        <Alert title="We could not remove it.">Please try again.</Alert>
      )}
      <p>
        No task uses it. It will no longer be suggested. You can make it again
        by adding it to a task.
      </p>
    </Confirm>
  );
}
