"use client";

// Task statuses (S23 mockup). The server enforces every rule; this only helps
// the person get it right the first time.
import Link from "next/link";
import { useState } from "react";
import {
  CATEGORIES,
  CATEGORY_LABELS,
  removalBlock,
  roleNote,
  taskCount,
  type Category,
} from "@/lib/status";
import type { StatusSettings } from "@/server/work/status-settings";
import { NoticeBanner } from "../../_components/notice-banner";
import { useDialog } from "../../clients/use-dialog";
import type { Notice } from "../../people/notice";
import { useAction } from "../../people/use-action";
import { moveStatus } from "./actions";
import { PostApproval, usePostApproval } from "./post-approval";
import { AddDialog, RemoveDialog, RenameDialog } from "./status-dialogs";

export type StatusRow = StatusSettings["statuses"][number];

type Open =
  | { kind: "add" }
  | { kind: "rename"; id: string }
  | { kind: "remove"; id: string };

const PILLS: Record<Category, string> = {
  NOT_STARTED: "pill",
  ACTIVE: "pill active",
  WAITING: "pill waiting",
  PARKED: "pill parked",
  DONE: "pill done",
};

const CHANGED: Notice = {
  tone: "warning",
  title: "The statuses changed while you were editing.",
  text: "This is the latest list. Make your change again.",
};

export function StatusesView({
  viewer,
  settings,
}: {
  viewer: string;
  settings: StatusSettings;
}) {
  const { notice, open, show, onNotice, onClose } = useDialog<Open>();
  const { busy, run } = useAction();
  const [moveNotice, setMoveNotice] = useState<Notice | null>(null);
  const { statuses, revision } = settings;
  const { target, retry, saved } = usePostApproval(viewer, settings);

  function move(row: StatusRow, direction: "up" | "down") {
    if (busy) return;
    setMoveNotice(null);
    void run(
      () => moveStatus(viewer, revision, row.id, direction),
      (result) => {
        if (result.status === "denied") {
          return setMoveNotice({
            tone: "danger",
            title: "You cannot change statuses.",
            text: "Only a workspace Admin can.",
          });
        }
        if (result.status === "changed") return setMoveNotice(CHANGED);
      },
      () =>
        setMoveNotice({
          tone: "danger",
          title: "We could not move that status.",
          text: "The order is unchanged.",
        }),
    );
  }

  const current = open && "id" in open ? statuses.find((s) => s.id === open.id) : null;

  return (
    <>
      <NoticeBanner notice={moveNotice ?? notice} />
      <p className="crumb">
        <Link href="/settings">Settings</Link>
      </p>
      <div className="phead">
        <div>
          <h1>Task statuses</h1>
          <p>Everyone in the workspace uses this list, in this order.</p>
        </div>
        <button
          className="btn btn-primary"
          type="button"
          onClick={() => {
            setMoveNotice(null);
            show({ kind: "add" });
          }}
        >
          New status
        </button>
      </div>

      <ul className="statuses">
        {statuses.map((row, index) => {
          const first = index === 0;
          const last = index === statuses.length - 1;
          const block = removalBlock(statuses, row.id);
          const known = target.state === "known";
          const afterApproval = known && row.id === target.id;
          // Any of them may be the locked one until the setting has loaded.
          const removable = block === null && known && !afterApproval;
          return (
            <li className="status" key={row.id}>
              <div>
                <span className={PILLS[row.category]}>{row.name}</span>
                {afterApproval && (
                  <span className="badge plain">After client approval</span>
                )}
              </div>
              <span className="meta">{CATEGORY_LABELS[row.category]}</span>
              <span className="meta">{taskCount(row.tasks)}</span>
              <div className="acts">
                <button
                  className="btn btn-secondary btn-small"
                  type="button"
                  aria-label={`Move ${row.name} up`}
                  aria-disabled={first || busy ? true : undefined}
                  onClick={() => !first && move(row, "up")}
                >
                  &#8593;
                </button>
                <button
                  className="btn btn-secondary btn-small"
                  type="button"
                  aria-label={`Move ${row.name} down`}
                  aria-disabled={last || busy ? true : undefined}
                  onClick={() => !last && move(row, "down")}
                >
                  &#8595;
                </button>
                <button
                  className="btn btn-secondary btn-small"
                  type="button"
                  aria-label={`Rename ${row.name}`}
                  onClick={() => {
                    setMoveNotice(null);
                    show({ kind: "rename", id: row.id });
                  }}
                >
                  Rename
                </button>
                <button
                  className="btn btn-secondary btn-small"
                  type="button"
                  aria-label={`Remove ${row.name}`}
                  aria-disabled={removable ? undefined : true}
                  aria-describedby={afterApproval ? `lock-${row.id}` : undefined}
                  title={
                    block === "last-in-category"
                      ? `The only ${CATEGORY_LABELS[row.category].toLowerCase()} status.`
                      : block === "last-with-role" && row.role
                        ? roleNote(row.role)
                        : known
                          ? undefined
                          : "Available once the setting below has loaded."
                  }
                  onClick={() => {
                    if (!removable) return;
                    setMoveNotice(null);
                    show({ kind: "remove", id: row.id });
                  }}
                >
                  Remove
                </button>
              </div>
              {afterApproval && (
                <p className="why" id={`lock-${row.id}`}>
                  Cannot be removed: tasks move here after a client approves.
                  Choose another status below first.
                </p>
              )}
            </li>
          );
        })}
      </ul>

      <PostApproval
        viewer={viewer}
        settings={settings}
        target={target}
        onRetry={retry}
        onSaved={saved}
      />

      {open?.kind === "add" && (
        <AddDialog
          viewer={viewer}
          settings={settings}
          categories={CATEGORIES}
          onNotice={onNotice}
          onClose={onClose}
        />
      )}
      {open?.kind === "rename" && current && (
        <RenameDialog
          viewer={viewer}
          settings={settings}
          status={current}
          onNotice={onNotice}
          onClose={onClose}
        />
      )}
      {open?.kind === "remove" && current && (
        <RemoveDialog
          viewer={viewer}
          settings={settings}
          status={current}
          onNotice={onNotice}
          onClose={onClose}
        />
      )}
    </>
  );
}

