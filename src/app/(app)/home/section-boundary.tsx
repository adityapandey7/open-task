"use client";

// Each My Work section fails on its own (S26 mockup): the rest of the page
// stays usable, and Try again reloads only the page's server data.
import { useRouter } from "next/navigation";
import { Component, startTransition, type ReactNode } from "react";
import { TaskIcon } from "../tasks/task-icon";

export class Catch extends Component<
  { children: ReactNode; failed: (retry: () => void) => ReactNode },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    return this.state.failed
      ? this.props.failed(() => this.setState({ failed: false }))
      : this.props.children;
  }
}

export function SectionBoundary({
  id,
  title,
  what,
  children,
}: {
  id: string;
  title: string;
  /** "tasks to review" */
  what: string;
  children: ReactNode;
}) {
  const router = useRouter();
  return (
    <Catch
      failed={(reset) => (
        <section
          className={id === "confirm" ? "mw-sec mw-card mw-err" : "mw-sec mw-err"}
          aria-labelledby={`h-${id}`}
        >
          <header>
            <h2 id={`h-${id}`}>{title}</h2>
          </header>
          <div className="alert alert-danger withicon" role="alert">
            <TaskIcon name="warn" />
            <div>
              <strong>We could not load {what}.</strong> The other sections are
              not affected.
            </div>
          </div>
          <button
            className="btn btn-secondary"
            type="button"
            onClick={() =>
              startTransition(() => {
                router.refresh();
                reset();
              })
            }
          >
            Try again
          </button>
        </section>
      )}
    >
      {children}
    </Catch>
  );
}
