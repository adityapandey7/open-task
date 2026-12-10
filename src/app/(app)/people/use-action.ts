"use client";

import { unstable_rethrow } from "next/navigation";
import { useRef, useState } from "react";

/** A full load: the shell and everything kept for Back are thrown away. */
export function loadAfresh(path: string) {
  window.location.assign(path);
}

/**
 * Calls one server action at a time. Refusals that make the screen itself out of
 * date are handled here; `done` gets everything else.
 */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const running = useRef(false);

  async function run<Result extends { status: string }>(
    call: () => Promise<Result>,
    done: (
      result: Exclude<Result, { status: "forbidden" | "stale" | "failed" }>,
    ) => void,
    failed: () => void,
  ) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    try {
      const result = await call();
      // Still busy until the next document replaces this one.
      if (result.status === "forbidden") {
        return loadAfresh("/people?notice=forbidden");
      }
      if (result.status === "stale") return window.location.reload();
      if (result.status === "failed") failed();
      else done(result as Parameters<typeof done>[0]);
    } catch (error) {
      unstable_rethrow(error); // The redirect to sign in.
      failed();
    }
    running.current = false;
    setBusy(false);
  }

  return { busy, run };
}
