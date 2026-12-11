"use client";

// The attention panel fails in two sizes (S48 mockup): one group that cannot
// be read says so in its own place and the other three stay; the whole panel
// says so when nothing could be read. Neither shows a zero for what failed,
// and Try again reloads only the page's server data.
import { useRouter } from "next/navigation";
import { startTransition, type ReactNode } from "react";
import { Catch } from "../home/section-boundary";

function useRetry(reset: () => void) {
  const router = useRouter();
  return () =>
    startTransition(() => {
      router.refresh();
      reset();
    });
}

function GroupFailed({
  id,
  title,
  hint,
  reset,
}: {
  id: string;
  title: string;
  hint: string;
  reset: () => void;
}) {
  const retry = useRetry(reset);
  return (
    <section className="ag" aria-labelledby={id} data-attention="failed">
      <header>
        <h3 id={id}>{title}</h3>
      </header>
      <p className="aghint">{hint}</p>
      <div className="alert alert-danger" role="alert">
        <strong>We could not load this group.</strong> The other groups are
        fine.
      </div>
      <div className="actions">
        <button
          className="btn btn-secondary btn-small"
          type="button"
          onClick={retry}
        >
          Try again
        </button>
      </div>
    </section>
  );
}

function PanelFailed({ reset }: { reset: () => void }) {
  const retry = useRetry(reset);
  return (
    <section className="attn" aria-labelledby="attn-h">
      <div className="sechead">
        <h2 id="attn-h">Needs attention</h2>
      </div>
      <div
        className="alert alert-danger"
        role="alert"
        style={{ margin: "0 0 var(--space-3)" }}
      >
        <strong>We could not load the tasks that need attention.</strong> The
        counts above and the task list are not affected.
      </div>
      <div className="actions">
        <button className="btn btn-secondary" type="button" onClick={retry}>
          Try again
        </button>
      </div>
    </section>
  );
}

export function GroupBoundary({
  id,
  title,
  hint,
  children,
}: {
  id: string;
  title: string;
  hint: string;
  children: ReactNode;
}) {
  return (
    <Catch
      failed={(reset) => (
        <GroupFailed id={id} title={title} hint={hint} reset={reset} />
      )}
    >
      {children}
    </Catch>
  );
}

export function PanelBoundary({ children }: { children: ReactNode }) {
  return (
    <Catch failed={(reset) => <PanelFailed reset={reset} />}>{children}</Catch>
  );
}
