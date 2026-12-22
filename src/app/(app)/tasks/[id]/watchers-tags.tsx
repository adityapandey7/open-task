"use client";

// The Watchers and Tags panels (S18). Each add or remove saves at once.
import { useId, useRef, useState, type FormEvent } from "react";
import {
  checkTag,
  TAG_MAX_LENGTH,
  TAGS_PER_TASK,
  TOO_MANY_TAGS,
} from "@/lib/task-activity";
import type { TaskPanels } from "@/server/work/task-panels";
import { useAction } from "../../people/use-action";
import { addTag, addWatcher, removeTag, removeWatcher } from "./actions";
import { useEnded } from "./gate";

interface Props {
  /** The membership the page was rendered for. */
  screen: string;
  taskKey: string;
}

type Message = { tone: "ok" | "error"; text: string } | null;

const NOT_SAVED = "We could not save that. Please try again.";

function Said({ message, id }: { message: Message; id?: string }) {
  if (!message) return null;
  return (
    <p
      id={id}
      className={message.tone === "ok" ? "ok" : "error-text"}
      role={message.tone === "ok" ? "status" : "alert"}
    >
      {message.text}
    </p>
  );
}

function Heading({ title, count }: { title: string; count: number }) {
  return (
    <h2>
      {title} <span className="count">{count}</span>
    </h2>
  );
}

export function Watchers({
  screen,
  taskKey,
  watchers,
  edit,
}: Props & Pick<TaskPanels, "watchers" | "edit">) {
  const { busy, run } = useAction();
  const [chosen, setChosen] = useState("");
  const [adding, setAdding] = useState(false);
  const [message, setMessage] = useState<Message>(null);
  const select = useRef<HTMLSelectElement>(null);
  const ended = useEnded();
  const id = useId();
  const options = edit?.watcherOptions ?? [];
  const picked = options.find((option) => option.id === chosen);
  const failed = () => setMessage({ tone: "error", text: NOT_SAVED });

  function save(
    call: () => ReturnType<typeof addWatcher>,
    done: string,
    after?: () => void,
  ) {
    setMessage(null);
    void run(
      call,
      (result) => {
        if (result.status === "denied") return ended("edit");
        if (result.status === "cannot-watch") {
          setMessage({
            tone: "error",
            text: "That person cannot watch this task.",
          });
        } else {
          setMessage({ tone: "ok", text: done });
        }
        setAdding(false);
        after?.();
      },
      () => {
        setAdding(false);
        failed();
      },
    );
  }

  function add(event: FormEvent) {
    event.preventDefault();
    if (!picked) return;
    setAdding(true);
    save(
      () => addWatcher(screen, taskKey, picked.id),
      `${picked.name} is now watching.`,
      () => setChosen(""),
    );
  }

  return (
    <section className="panel" aria-label="Watchers">
      <Heading title="Watchers" count={watchers.length} />
      {watchers.length === 0 ? (
        <p className="muted">No watchers.</p>
      ) : (
        <ul className="chips">
          {watchers.map((watcher) => {
            const label = watcher.name + (watcher.you ? " (you)" : "");
            return (
              <li className={edit ? "chip" : "chip ro"} key={watcher.id}>
                <span>
                  {label}
                  {watcher.deactivated && (
                    <span className="flag"> (deactivated)</span>
                  )}
                </span>
                {edit && (
                  <button
                    type="button"
                    disabled={busy}
                    aria-label={`Remove ${label}${watcher.deactivated ? " (deactivated)" : ""}`}
                    onClick={() => {
                      select.current?.focus();
                      save(
                        () => removeWatcher(screen, taskKey, watcher.id),
                        `${watcher.name} is no longer watching.`,
                      );
                    }}
                  >
                    &times;
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {edit && (
        <form onSubmit={add}>
          <label htmlFor={id}>Add a watcher</label>
          <div className="addrow">
            <select
              id={id}
              ref={select}
              value={picked ? chosen : ""}
              disabled={adding || options.length === 0}
              onChange={(event) => {
                setChosen(event.target.value);
                setMessage(null);
              }}
            >
              <option value="">
                {options.length === 0 ? "No one else to add" : "Choose a person"}
              </option>
              {options.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </select>
            <button
              className="btn btn-secondary btn-small"
              type="submit"
              disabled={busy || options.length === 0}
            >
              {adding ? "Adding..." : "Add"}
            </button>
          </div>
          {picked?.guest && (
            <p className="hint">
              {picked.name.split(" ")[0]} will be able to read this task. Guests
              do not see internal comments or history.
            </p>
          )}
          <Said message={message} />
        </form>
      )}
    </section>
  );
}

export function Tags({
  screen,
  taskKey,
  tags,
  edit,
}: Props & Pick<TaskPanels, "tags" | "edit">) {
  const { busy, run } = useAction();
  const [value, setValue] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [adding, setAdding] = useState(false);
  const [message, setMessage] = useState<Message>(null);
  const input = useRef<HTMLInputElement>(null);
  const ended = useEnded();
  const id = useId();
  const failed = () => setMessage({ tone: "error", text: NOT_SAVED });

  const typed = value.trim();
  const lower = typed.toLowerCase();
  const matches = (edit?.tagOptions ?? [])
    .filter((name) => name.toLowerCase().includes(lower))
    .slice(0, 6)
    .map((name) => ({ name, label: name }));
  const exists = [
    ...(edit?.tagOptions ?? []),
    ...tags.map((tag) => tag.name),
  ].some((name) => name.toLowerCase() === lower);
  const suggestions =
    open && typed
      ? exists
        ? matches
        : [...matches, { name: typed, label: `Create "${typed}"` }]
      : [];
  const current = Math.min(active, suggestions.length - 1);

  function add(name: string) {
    setOpen(false);
    const checked = checkTag(name);
    const already =
      checked.status === "ok" &&
      tags.some(
        (tag) => tag.name.toLowerCase() === checked.value.toLowerCase(),
      );
    if (checked.status !== "malformed" && !already && name.trim()) {
      if (tags.length >= TAGS_PER_TASK) {
        return setMessage({ tone: "error", text: TOO_MANY_TAGS });
      }
      if (checked.status === "invalid") {
        return setMessage({ tone: "error", text: checked.error });
      }
    }
    if (!name.trim()) return;
    setMessage(null);
    setAdding(true);
    void run(
      () => addTag(screen, taskKey, name),
      (result) => {
        setAdding(false);
        if (result.status === "denied") return ended("edit");
        if (result.status === "invalid") {
          return setMessage({ tone: "error", text: result.error });
        }
        setValue("");
        setMessage({ tone: "ok", text: `Tag ${result.name} added.` });
      },
      () => {
        setAdding(false);
        failed();
      },
    );
  }

  function remove(tag: { id: string; name: string }) {
    input.current?.focus();
    setMessage(null);
    void run(
      () => removeTag(screen, taskKey, tag.id),
      (result) => {
        if (result.status === "denied") return ended("edit");
        setMessage({ tone: "ok", text: `Tag ${tag.name} removed.` });
      },
      failed,
    );
  }

  const invalid =
    message?.tone === "error" && message.text !== NOT_SAVED ? true : undefined;

  return (
    <section className="panel" aria-label="Tags">
      <Heading title="Tags" count={tags.length} />
      {tags.length === 0 ? (
        <p className="muted">No tags.</p>
      ) : (
        <ul className="chips">
          {tags.map((tag) => (
            <li className={edit ? "chip" : "chip ro"} key={tag.id}>
              <span>{tag.name}</span>
              {edit && (
                <button
                  type="button"
                  disabled={busy}
                  aria-label={`Remove ${tag.name}`}
                  onClick={() => remove(tag)}
                >
                  &times;
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {edit && (
        <form
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            add(value);
          }}
        >
          <label htmlFor={id}>Add a tag</label>
          <div className="addrow">
            <input
              id={id}
              ref={input}
              value={value}
              autoComplete="off"
              readOnly={adding}
              role="combobox"
              aria-expanded={suggestions.length > 0}
              aria-controls={`${id}-list`}
              aria-activedescendant={
                suggestions.length > 0 ? `${id}-${current}` : undefined
              }
              aria-invalid={invalid}
              onChange={(event) => {
                setValue(event.target.value);
                setOpen(true);
                setActive(0);
                setMessage(null);
              }}
              onBlur={() => setOpen(false)}
              onKeyDown={(event) => {
                if (suggestions.length === 0) return;
                const step =
                  event.key === "ArrowDown"
                    ? 1
                    : event.key === "ArrowUp"
                      ? -1
                      : 0;
                if (step) {
                  event.preventDefault();
                  setActive(
                    (current + step + suggestions.length) % suggestions.length,
                  );
                } else if (event.key === "Enter") {
                  event.preventDefault();
                  add(suggestions[current].name);
                } else if (event.key === "Escape") {
                  setOpen(false);
                }
              }}
            />
            <button
              className="btn btn-secondary btn-small"
              type="submit"
              disabled={busy}
              // Keeps focus in the field: leaving it closes the list, and a page
              // that gets shorter can move this button from under the pointer
              // before the click (S111).
              onMouseDown={(event) => event.preventDefault()}
            >
              {adding ? "Adding..." : "Add"}
            </button>
          </div>
          {suggestions.length > 0 && (
            <>
              <div className="listbox">
                <ul id={`${id}-list`} role="listbox" aria-label="Tags to add">
                  {suggestions.map((suggestion, index) => (
                    <li
                      key={suggestion.label}
                      id={`${id}-${index}`}
                      role="option"
                      aria-selected={index === current}
                      className={index === current ? "sel" : undefined}
                      // Keeps focus, so that the list is still there to click.
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => add(suggestion.name)}
                    >
                      {suggestion.label}
                    </li>
                  ))}
                </ul>
              </div>
              <p className="hint">
                Up to {TAG_MAX_LENGTH} characters, {TAGS_PER_TASK} tags per
                task.
              </p>
            </>
          )}
          <Said message={message} />
        </form>
      )}
    </section>
  );
}
