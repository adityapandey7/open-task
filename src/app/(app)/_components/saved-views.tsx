"use client";

// Personal saved views on Tasks, the Dashboard and My Work (S52 mockup): a Views
// menu and a Save view button in the toolbar row above the filter bar, the
// dialogs to save, rename and delete, and the "Viewing ..." strip once a view is
// open. The address is the state: opening a view navigates to its filters with
// `savedView=<id>` added, so reload, Back and a pasted link keep it.
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import {
  canSave,
  checkName,
  describeView,
  failureText,
  NAME_MAX,
  openHref,
  parseViewQuery,
  sameAsView,
  SURFACE_LABEL,
  SURFACE_PATH,
  viewSummary,
  type Surface,
  type ViewFailure,
} from "@/lib/saved-views";
import { archivedNotice, type FilterOptions } from "@/lib/task-filters";
import {
  serialiseTaskQuery,
  taskQueryHref,
  type TaskQuery,
} from "@/lib/task-query";
import type { SavedViewItem } from "@/server/work/saved-views";
import { Busy } from "../../_components/ui";
import { Modal } from "../people/modal";
import { useAction } from "../people/use-action";
import {
  deleteViewAction,
  loadViews,
  renameViewAction,
  saveCopyAction,
  saveViewAction,
  shareViewAction,
  unshareViewAction,
  updateViewAction,
  type ViewChange,
  type ViewsLoad,
} from "./saved-view-actions";
import { useWorkspaceName } from "./shell-context";
import { AlertIcon, InfoIcon, TickIcon } from "./state-icons";

const Bookmark = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <path
      d="M6 4h12v17l-6-4-6 4V4z"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinejoin="round"
    />
  </svg>
);

const Chevron = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <path
      d="m6 9 6 6 6-6"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

/** What the server said that is a refusal to show in the dialog. */
function failureOf(result: ViewChange): ViewFailure | null {
  if (result.status === "invalid") {
    const { status, ...failure } = result;
    void status;
    return failure as ViewFailure;
  }
  if (result.status === "gone") return { error: "gone" };
  if (result.status === "denied") return { error: "gone" };
  return null;
}

/**
 * The name dialog of Save view, Save as new view, Save a copy and Rename.
 * `sharing` adds the "Share with the team" choice (Admin and Manager) or, when
 * false, the line that says who can share. `summary` lists what is saved.
 */
function NameDialog({
  title,
  action,
  shareAction,
  surface,
  initial,
  note = "Only you can see this view.",
  sharing = null,
  summary = null,
  run,
  onSaved,
  onClose,
}: {
  title: string;
  action: string;
  shareAction?: string;
  surface: Surface;
  initial: string;
  note?: string;
  sharing?: { allowed: boolean } | null;
  summary?: [label: string, value: string][] | null;
  run: (name: string, share: boolean) => Promise<ViewChange>;
  onSaved: (result: Extract<ViewChange, { status: "saved" }>) => void;
  onClose: () => void;
}) {
  const { busy, run: call } = useAction();
  const [name, setName] = useState(initial);
  const [share, setShare] = useState(false);
  const [failure, setFailure] = useState<{ value: ViewFailure } | null>(null);
  const [problem, setProblem] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const id = useId();
  useEffect(() => {
    if (failure && failure.value.error !== "limit") field.current?.focus();
  }, [failure]);

  const count = [...name].length;

  function submit(event: FormEvent, close: () => void) {
    event.preventDefault();
    setProblem(false);
    const check = checkName(name);
    if (!check.ok) {
      setFailure({
        value:
          check.error === "empty"
            ? { error: "empty" }
            : { error: "too-long", length: check.length },
      });
      return;
    }
    setFailure(null);
    void call(
      () => run(check.name, share),
      (result) => {
        if (result.status === "saved") {
          close();
          onSaved(result);
          return;
        }
        setFailure({ value: failureOf(result) ?? { error: "gone" } });
      },
      () => setProblem(true),
    );
  }

  const fieldError =
    failure && failure.value.error !== "limit" ? failure.value : null;
  const limit = failure?.value.error === "limit" ? failure.value : null;
  return (
    <Modal title={title} busy={busy} onClose={onClose}>
      {(close) => (
        <form noValidate onSubmit={(event) => submit(event, close)}>
          {problem && !busy && (
            <div className="alert alert-danger" role="alert">
              <strong>We could not save the view.</strong> Please try again.
            </div>
          )}
          {limit && (
            <div className="alert alert-danger" role="alert">
              <strong>
                You have 50 views on {SURFACE_LABEL[surface]}.
              </strong>{" "}
              Delete one you no longer use before saving another.
            </div>
          )}
          <div className="field">
            <label htmlFor={id}>View name</label>
            <input
              ref={field}
              id={id}
              type="text"
              autoComplete="off"
              placeholder="For example: Overdue for Acme"
              data-autofocus
              value={name}
              readOnly={busy}
              onChange={(event) => setName(event.target.value)}
              aria-invalid={fieldError ? true : undefined}
              aria-describedby={fieldError ? `${id}-error` : `${id}-note`}
            />
            {fieldError && (
              <p className="error-text sv-err" id={`${id}-error`} role="alert">
                <AlertIcon />
                <span>{failureText(fieldError, surface)}</span>
              </p>
            )}
            <p className="sv-note" id={`${id}-note`}>
              <span>
                {sharing?.allowed && share
                  ? "Everyone who can open this page will see this view."
                  : note}
              </span>
              <span aria-label={`${count} of ${NAME_MAX} characters`}>
                {count} of {NAME_MAX}
              </span>
            </p>
          </div>
          {sharing?.allowed && (
            <div>
              <label
                className={share ? "sv-share on" : "sv-share"}
                htmlFor={`${id}-share`}
              >
                <input
                  id={`${id}-share`}
                  type="checkbox"
                  checked={share}
                  disabled={busy}
                  onChange={(event) => setShare(event.target.checked)}
                />
                <span>
                  Share with the team
                  <span className="sv-sharehelp">
                    Everyone who can open this page sees it in their Views menu.
                    Each person sees only the tasks they are allowed to see.
                    Clients cannot see it.
                  </span>
                </span>
              </label>
            </div>
          )}
          {sharing && !sharing.allowed && (
            <p className="sv-sharehelp">
              Only Admins and Managers can share views with the team.
            </p>
          )}
          {summary && (
            <>
              <dl className="sv-sum">
                {summary.map(([label, value]) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>{value}</dd>
                  </div>
                ))}
              </dl>
              <p className="sv-note">
                The page number is not saved, and &quot;This week&quot; stays
                relative to today.
              </p>
            </>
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
                <Busy>Saving...</Busy>
              ) : sharing?.allowed && share ? (
                (shareAction ?? "Save and share")
              ) : (
                action
              )}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}

function DeleteDialog({
  view,
  viewer,
  onDeleted,
  onClose,
}: {
  view: SavedViewItem;
  viewer: string;
  onDeleted: () => void;
  onClose: () => void;
}) {
  const { busy, run } = useAction();
  const [problem, setProblem] = useState(false);
  return (
    <Modal title="Delete this view?" busy={busy} onClose={onClose}>
      {(close) => (
        <>
          {problem && !busy && (
            <div className="alert alert-danger" role="alert">
              <strong>We could not delete the view.</strong> Please try again.
            </div>
          )}
          {!view.shared ? (
            <p>
              <strong>{view.name}</strong> will be deleted. Your tasks are not
              changed.
            </p>
          ) : view.mine ? (
            <p>
              <strong>{view.name}</strong> is shared with the team. Deleting
              removes it for everyone, and their saved links stop working. Tasks
              are not changed.
            </p>
          ) : (
            <p>
              <strong>{view.name}</strong> was created by {view.ownerName} and is
              shared with the team. Deleting removes it for everyone, including{" "}
              {view.ownerName}. Tasks are not changed.
            </p>
          )}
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
              className="btn btn-danger"
              type="button"
              disabled={busy}
              onClick={() => {
                setProblem(false);
                void run(
                  () => deleteViewAction(viewer, view.id),
                  () => {
                    close();
                    onDeleted();
                  },
                  () => setProblem(true),
                );
              }}
            >
              {busy ? (
                <Busy>Deleting...</Busy>
              ) : view.shared && !view.mine ? (
                "Delete for everyone"
              ) : (
                "Delete view"
              )}
            </button>
          </div>
        </>
      )}
    </Modal>
  );
}

/** Share with the team, and Stop sharing: a confirmation with a primary action. */
function ShareDialog({
  view,
  viewer,
  stop,
  onDone,
  onClose,
}: {
  view: SavedViewItem;
  viewer: string;
  stop: boolean;
  onDone: () => void;
  onClose: () => void;
}) {
  const { busy, run } = useAction();
  const [problem, setProblem] = useState(false);
  const workspace = useWorkspaceName();
  return (
    <Modal
      title={stop ? `Stop sharing "${view.name}"?` : `Share "${view.name}" with the team?`}
      busy={busy}
      onClose={onClose}
    >
      {(close) => (
        <>
          {problem && !busy && (
            <div className="alert alert-danger" role="alert">
              <strong>
                We could not {stop ? "stop sharing" : "share"} this view.
              </strong>{" "}
              Something went wrong on our side. It is still a{" "}
              {stop ? "shared" : "personal"} view. Try again.
            </div>
          )}
          {stop ? (
            <p>
              It goes back to being a personal view. Teammates no longer see it
              in their Views menu and a saved link to it stops working for them.
              Your filters and the view itself are unchanged.
            </p>
          ) : (
            <>
              <p>
                Admins, Managers, Members and Guests in {workspace} can open this
                view. Clients cannot.
              </p>
              <p>
                Each person sees only the tasks they are allowed to see, so their
                list can differ from yours. You and any Admin can rename or
                delete it, and you can stop sharing it.
              </p>
            </>
          )}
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
              onClick={() => {
                setProblem(false);
                void run(
                  () =>
                    stop
                      ? unshareViewAction(viewer, view.id)
                      : shareViewAction(viewer, view.id),
                  (result) => {
                    if (result.status === "saved") {
                      close();
                      onDone();
                    } else {
                      setProblem(true);
                    }
                  },
                  () => setProblem(true),
                );
              }}
            >
              {busy ? (
                <Busy>{stop ? "Stopping..." : "Sharing..."}</Busy>
              ) : stop ? (
                "Stop sharing"
              ) : (
                "Share with team"
              )}
            </button>
          </div>
        </>
      )}
    </Modal>
  );
}

type Dialog =
  | { kind: "save" }
  | { kind: "rename"; view: SavedViewItem }
  | { kind: "delete"; view: SavedViewItem }
  | { kind: "share"; view: SavedViewItem; stop: boolean }
  | { kind: "copy"; view: SavedViewItem }
  | null;

/** "Copy of ..." kept inside the name limit. */
const copyName = (name: string) => {
  const text = `Copy of ${name}`;
  return [...text].slice(0, NAME_MAX).join("");
};

export function SavedViews({
  surface,
  viewerId,
  mayShare,
  query,
  asked,
  options,
  asOf,
  opened,
  unavailable,
  children,
}: {
  surface: Surface;
  viewerId: string;
  /** Admin and Manager may share a view with the team. */
  mayShare: boolean;
  /** What the page applies now. */
  query: TaskQuery;
  /**
   * What the address says, before the viewer's own permissions drop a value
   * they cannot use. A shared view opened by someone with narrower access is
   * unchanged, not "changed".
   */
  asked?: TaskQuery;
  options: FilterOptions;
  asOf: string;
  /** The view this address was opened from, when it is one of the viewer's. */
  opened: SavedViewItem | null;
  /** The address names a view the viewer cannot open. */
  unavailable: boolean;
  /** The Group by control: it sits between Views and Save view. */
  children: ReactNode;
}) {
  const router = useRouter();
  const path = SURFACE_PATH[surface];
  const page = SURFACE_LABEL[surface];
  const now = new Date(asOf);
  const [menu, setMenu] = useState(false);
  const [list, setList] = useState<ViewsLoad | "loading">("loading");
  const [more, setMore] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [flash, setFlash] = useState<string | null>(null);
  /** The view that was open here when it was deleted: its filters stay on. */
  const [deleted, setDeleted] = useState<string | null>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const update = useAction();
  const [updateProblem, setUpdateProblem] = useState(false);

  const changed = opened
    ? !sameAsView(surface, asked ?? query, opened.query)
    : false;
  // The opened view holds custom field filters that Simple mode hides (E08
  // S69): it opens without them, and a save from here would lose them.
  const holdsHidden =
    opened !== null &&
    options.custom === undefined &&
    /(^|&)cf\./.test(opened.query);
  const saveable = canSave(query) && (!opened || changed) && !holdsHidden;
  const archived = opened ? archivedNotice(query, options) : null;

  async function fetchList() {
    setList("loading");
    try {
      setList(await loadViews(viewerId, surface));
    } catch {
      setList({ status: "failed" });
    }
  }

  function toggle() {
    if (!menu) void fetchList();
    setFlash(null);
    setDeleted(null);
    setMore(null);
    setMenu(!menu);
  }

  useEffect(() => {
    if (!menu) return;
    const away = (event: MouseEvent) => {
      if (!wrap.current?.contains(event.target as Node)) setMenu(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMenu(false);
        button.current?.focus();
      }
    };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", escape);
    };
  }, [menu]);

  const here = () => taskQueryHref(path, { ...query, savedView: null });

  /** One line of the menu: the view, its badge and its actions for this viewer. */
  function viewRow(view: SavedViewItem) {
    const description = describeView(
      parseViewQuery(surface, view.query),
      options,
      now,
      surface,
    );
    const choose = (next: Dialog) => {
      setMenu(false);
      setDialog(next);
    };
    return (
      <li key={view.id} className="sv-item" data-view={view.name}>
        <div className="sv-itemrow">
          <Link
            className="sv-open"
            href={openHref(surface, view)}
            aria-current={opened?.id === view.id ? "true" : undefined}
            onClick={() => setMenu(false)}
          >
            <span className="sv-title">
              <span className="sv-vname">{view.name}</span>
              <span className={view.shared ? "sv-pill shared" : "sv-pill"}>
                {view.shared ? "Shared" : "Personal"}
              </span>
            </span>
            <span className="sv-desc">
              {view.mine ? "" : `Shared by ${view.ownerName}. `}
              {description}
            </span>
          </Link>
          <button
            type="button"
            className="sv-more"
            aria-label={`Actions for ${view.name}`}
            aria-expanded={more === view.id}
            onClick={() => setMore(more === view.id ? null : view.id)}
          >
            <span aria-hidden="true">⋮</span>
          </button>
        </div>
        {more === view.id && (
          <div className="sv-actions">
            {view.canChange && (
              <button type="button" onClick={() => choose({ kind: "rename", view })}>
                Rename
              </button>
            )}
            {view.canShare && (
              <button
                type="button"
                onClick={() => choose({ kind: "share", view, stop: false })}
              >
                Share with team
              </button>
            )}
            {view.canUnshare && (
              <button
                type="button"
                onClick={() => choose({ kind: "share", view, stop: true })}
              >
                Stop sharing
              </button>
            )}
            {!view.mine && !view.canChange && (
              <button type="button" onClick={() => choose({ kind: "copy", view })}>
                Save a copy
                <small>Adds a personal view you can change</small>
              </button>
            )}
            {view.canChange && (
              <button
                type="button"
                className="danger"
                onClick={() => choose({ kind: "delete", view })}
              >
                Delete view
              </button>
            )}
          </div>
        )}
      </li>
    );
  }

  return (
    <div className="sv" data-testid="saved-views">
      {unavailable && (
        <div className="alert alert-info sv-gone" role="status">
          <strong>That view is not available.</strong> It may have been
          deleted or is no longer shared. Showing{" "}
          {surface === "MY_WORK" ? "your work" : "all tasks"}.
        </div>
      )}
      {deleted !== null && !opened && (
        <div className="alert alert-info sv-gone" role="status">
          <strong>The view &quot;{deleted}&quot; was deleted.</strong> Its filters
          are still applied here, but they are no longer saved.
        </div>
      )}
      <div className="sv-row">
        <div className="sv-wrap" ref={wrap}>
          <button
            ref={button}
            type="button"
            className={opened ? "tf-btn sv-btn has" : "tf-btn sv-btn"}
            aria-haspopup="true"
            aria-expanded={menu}
            data-field="views"
            onClick={toggle}
          >
            <Bookmark />
            <span className="sv-name">{opened ? opened.name : "Views"}</span>
            <Chevron />
          </button>
          {menu && (
            <div className="tf-pop sv-pop" role="group" aria-label="Your views">
              <p className="sv-head">Your views on {page}</p>
              {list === "loading" ? (
                <p className="sv-plain" role="status">
                  Loading your views...
                </p>
              ) : list.status !== "ok" ? (
                <div className="sv-plain">
                  <p role="alert">
                    <strong>We could not load your views.</strong>
                  </p>
                  <button
                    type="button"
                    className="btn btn-secondary btn-small"
                    onClick={() => void fetchList()}
                  >
                    Try again
                  </button>
                </div>
              ) : list.views.length === 0 ? (
                <p className="sv-plain">
                  <strong>No saved views yet.</strong> Set a filter or a
                  grouping, then choose Save view to keep it here.
                </p>
              ) : (
                <>
                  {list.views.some((view) => view.mine) ? (
                    <ul className="sv-list" aria-label="Your views">
                      {list.views.filter((view) => view.mine).map(viewRow)}
                    </ul>
                  ) : (
                    <p className="sv-plain">You have no views of your own yet.</p>
                  )}
                  {list.views.some((view) => !view.mine) && (
                    <>
                      <p className="sv-section">Shared with the team</p>
                      <ul className="sv-list" aria-label="Shared with the team">
                        {list.views.filter((view) => !view.mine).map(viewRow)}
                      </ul>
                    </>
                  )}
                </>
              )}
              {!canSave(query) && (
                <p className="sv-foot">Set a filter or a grouping to save a view.</p>
              )}
            </div>
          )}
        </div>
        {children}
        <div className="sv-save">
          {!canSave(query) && (
            <span className="sv-hint">Set a filter or grouping to save a view</span>
          )}
          <button
            type="button"
            className="btn btn-secondary"
            disabled={!saveable}
            onClick={() => setDialog({ kind: "save" })}
          >
            Save view
          </button>
        </div>
      </div>

      {opened && (
        <div className={changed ? "sv-strip changed" : "sv-strip"} data-testid="viewing">
          <div className="sv-stripmain">
            <p>
              Viewing <strong>{opened.name}</strong>{" "}
              <span className={opened.shared ? "sv-pill shared" : "sv-pill"}>
                {!opened.shared
                  ? "Personal"
                  : opened.mine
                    ? "Shared with team"
                    : `Shared by ${opened.ownerName}`}
              </span>
            </p>
            {opened.shared && !changed && (
              <p className="sv-stripnote">
                {opened.mine
                  ? "Teammates who can open this page see this view in their Views menu. Each of them sees only the tasks they are allowed to see."
                  : `You see only the tasks you can access, so your list can differ from ${opened.ownerName}'s.`}
              </p>
            )}
            {changed && (
              <p className="sv-stripnote">
                {opened.canChange
                  ? "You changed the filters or grouping. The saved view is not changed."
                  : `You changed the filters or grouping. Only ${opened.ownerName} or an Admin can change the shared view.`}
              </p>
            )}
            {holdsHidden && (
              <p className="sv-stripnote" data-testid="hidden-custom">
                The view &quot;{opened.name}&quot; has field filters that apply
                again in Advanced mode. It can&apos;t be re-saved while they are
                hidden.
              </p>
            )}
            {updateProblem && (
              <p className="error-text" role="alert">
                We could not update the view. Please try again.
              </p>
            )}
          </div>
          {changed && (
            <div className="sv-stripacts">
              {opened.canChange && (
              <button
                type="button"
                className="btn btn-primary"
                disabled={update.busy || holdsHidden}
                onClick={() => {
                  setUpdateProblem(false);
                  void update.run(
                    () =>
                      updateViewAction(
                        viewerId,
                        opened.id,
                        serialiseTaskQuery(query),
                      ),
                    (result) => {
                      if (result.status === "saved") {
                        setFlash("View updated");
                        router.refresh();
                      } else {
                        router.push(here());
                      }
                    },
                    () => setUpdateProblem(true),
                  );
                }}
              >
                {update.busy ? <Busy>Updating...</Busy> : "Update view"}
              </button>
              )}
              <button
                type="button"
                className={
                  opened.canChange ? "btn btn-secondary" : "btn btn-primary"
                }
                onClick={() => setDialog({ kind: "save" })}
              >
                {opened.canChange ? "Save as new view" : "Save as my own view"}
              </button>
              <Link className="btn btn-secondary" href={openHref(surface, opened)}>
                {opened.mine || opened.canChange
                  ? "Back to saved view"
                  : "Back to shared view"}
              </Link>
            </div>
          )}
        </div>
      )}

      {archived && (
        <div className="alert alert-info sv-archived" role="status">
          <InfoIcon />
          <p>
            <strong>{archived.title}</strong> {archived.text}
          </p>
        </div>
      )}

      {flash && (
        <p className="sv-flash" role="status">
          <TickIcon />
          <span>{flash}</span>
        </p>
      )}

      {dialog?.kind === "save" && (
        <NameDialog
          title={
            opened ? (opened.canChange ? "Save as new view" : "Save as my own view") : "Save view"
          }
          action="Save view"
          shareAction="Save and share"
          surface={surface}
          initial=""
          sharing={{ allowed: mayShare }}
          summary={viewSummary(surface, query, options, now)}
          run={(name, share) =>
            saveViewAction(
              viewerId,
              surface,
              name,
              serialiseTaskQuery(query),
              share,
            )
          }
          onSaved={(result) => {
            setFlash(
              result.view.shared
                ? "View saved and shared with the team"
                : "View saved",
            );
            router.push(openHref(surface, result.view));
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === "rename" && (
        <NameDialog
          title="Rename view"
          action="Rename"
          surface={surface}
          initial={dialog.view.name}
          note={
            dialog.view.shared
              ? "Teammates see the new name."
              : "Only you can see this view."
          }
          run={(name) => renameViewAction(viewerId, dialog.view.id, name)}
          onSaved={(result) => {
            setFlash(`View renamed to ${result.view.name}`);
            if (opened?.id === dialog.view.id) router.refresh();
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === "copy" && (
        <NameDialog
          title="Save a copy"
          action="Save a copy"
          surface={surface}
          initial={copyName(dialog.view.name)}
          note="Adds a personal view only you can see."
          run={(name) => saveCopyAction(viewerId, dialog.view.id, name)}
          onSaved={(result) => {
            setFlash("View saved");
            router.push(openHref(surface, result.view));
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === "share" && (
        <ShareDialog
          view={dialog.view}
          viewer={viewerId}
          stop={dialog.stop}
          onDone={() => {
            setFlash(
              dialog.stop
                ? `Stopped sharing ${dialog.view.name}`
                : "Shared with the team",
            );
            router.refresh();
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === "delete" && (
        <DeleteDialog
          view={dialog.view}
          viewer={viewerId}
          onDeleted={() => {
            if (opened?.id === dialog.view.id) {
              setDeleted(dialog.view.name);
              router.push(here());
            } else {
              setFlash(`${dialog.view.name} was deleted`);
            }
          }}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  );
}
