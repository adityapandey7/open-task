"use client";

// "Try again" after a page's data failed to load: asks the server for the page
// again, keeping the shell.
import { useRouter } from "next/navigation";
import { useTransition } from "react";

export function RetryButton({ small = false }: { small?: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <button
      className={small ? "btn btn-secondary btn-small" : "btn btn-secondary"}
      type="button"
      disabled={pending}
      onClick={() => start(() => router.refresh())}
    >
      Try again
    </button>
  );
}
