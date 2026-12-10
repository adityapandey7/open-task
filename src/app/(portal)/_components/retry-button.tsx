"use client";

// "Try again" after a page's data failed to load: asks the server for the page
// again, keeping the shell.
import { useRouter } from "next/navigation";
import { useTransition } from "react";

export function RetryButton() {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <button
      className="btn btn-secondary"
      type="button"
      disabled={pending}
      onClick={() => start(() => router.refresh())}
    >
      Try again
    </button>
  );
}
