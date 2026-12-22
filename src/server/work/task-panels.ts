// What the panels around one task may show and offer (S18 to S20). No Next.js
// imports.
import { forWorkspace, type Person, type ScopedData } from "../data";
import { can } from "../policy/permissions";
import type { Db, WorkActor } from "./actor";
import { maySee } from "./comments";
import { findVisibleTask, listFilter } from "./tasks";

export interface WatcherView {
  id: string;
  name: string;
  deactivated: boolean;
  you: boolean;
}

export interface WatcherOption {
  id: string;
  name: string;
  /** "Farah Khan (Guest)" */
  label: string;
  guest: boolean;
}

export interface MentionCandidate {
  id: string;
  name: string;
  label: string;
  /** False for someone who may be mentioned in Shared comments only. */
  internal: boolean;
}

export interface TaskPanels {
  watchers: WatcherView[];
  tags: { id: string; name: string }[];
  /** Null for someone who may only read watchers and tags. */
  edit: {
    watcherOptions: WatcherOption[];
    /**
     * Tags not on this task: every one of the workspace for an Admin; for anyone
     * else only those on a task they may see (S107).
     */
    tagOptions: string[];
  } | null;
  /** Null for someone who may not post. */
  composer: {
    /** False while the task is Internal. */
    sharedAllowed: boolean;
    client: string | null;
    candidates: MentionCandidate[];
  } | null;
  seesInternal: boolean;
  internalTask: boolean;
  history: boolean;
}

const named = (person: { name: string | null; email: string }) =>
  person.name ?? person.email;

/** As in the filter bar, a tag of work the actor may not see is not named. */
async function tagsToSuggest(
  actor: WorkActor,
  data: Pick<ScopedData, "clients" | "tags">,
) {
  if (actor.role === "ADMIN") return data.tags.list();
  const filter = await listFilter(actor, data);
  return filter ? data.tags.onTasksOf(filter) : [];
}

export async function getTaskPanels(
  actor: WorkActor,
  key: unknown,
  db?: Db,
): Promise<TaskPanels | null> {
  const data = forWorkspace(actor, db);
  const found = await findVisibleTask(actor, key, data);
  if (!found) return null;
  const { task, facts } = found;
  const edits = can(actor, "task.editWatchersTags", facts);
  const posts = can(actor, "comment.post", facts);
  const [people, suggested] = await Promise.all([
    edits || posts ? data.members.people() : [],
    edits ? tagsToSuggest(actor, data) : [],
  ]);

  const watching = new Set(task.watchers.map((w) => w.membershipId));
  const about = (person: Person) => ({
    inAssignedClient: !!task.client?.managerIds.includes(person.id),
    isTaskOwner: person.id === task.owner.membershipId,
    isWatcher: watching.has(person.id),
  });
  const active = people.filter((person) => person.deactivatedAt === null);

  const watcherOptions = () =>
    active
      .filter(
        (person) =>
          !watching.has(person.id) &&
          person.id !== task.owner.membershipId &&
          can(person, "task.view", { ...about(person), isWatcher: true }),
      )
      .map((person) => ({
        id: person.id,
        name: named(person),
        label:
          named(person) +
          (person.id === actor.membershipId
            ? " (you)"
            : person.role === "MANAGER"
              ? " (Manager)"
              : person.role === "GUEST"
                ? " (Guest)"
                : ""),
        guest: person.role === "GUEST",
      }))
      .sort((a, b) => a.name.localeCompare(b.name));

  // The owner, then Managers, then watchers, then the rest.
  const candidates = () =>
    active
      .filter(
        (person) =>
          person.id !== actor.membershipId &&
          maySee(person, about(person), "SHARED"),
      )
      .map((person) => {
        const { isTaskOwner, isWatcher } = about(person);
        const [rank, note] = isTaskOwner
          ? [0, " (owner)"]
          : person.role === "GUEST"
            ? [3, " (Guest)"]
            : person.role === "MANAGER"
              ? [1, " (Manager)"]
              : isWatcher
                ? [2, " (watching)"]
                : [4, ""];
        return {
          rank,
          id: person.id,
          name: named(person),
          label: named(person) + note,
          internal: maySee(person, about(person), "INTERNAL"),
        };
      })
      .sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name))
      .map(({ id, name, label, internal }) => ({ id, name, label, internal }));

  const on = new Set(task.tags.map((tag) => tag.id));
  return {
    watchers: task.watchers.map((watcher) => ({
      id: watcher.membershipId,
      name: named(watcher),
      deactivated: watcher.deactivatedAt !== null,
      you: watcher.membershipId === actor.membershipId,
    })),
    tags: task.tags,
    edit: edits
      ? {
          watcherOptions: watcherOptions(),
          tagOptions: suggested.filter(({ id }) => !on.has(id)).map((t) => t.name),
        }
      : null,
    composer: posts
      ? {
          sharedAllowed: task.visibility === "SHARED",
          client: task.client?.name ?? null,
          candidates: candidates(),
        }
      : null,
    seesInternal: can(actor, "comment.viewInternal", facts),
    internalTask: task.visibility === "INTERNAL",
    history: can(actor, "task.viewHistory", facts),
  };
}
