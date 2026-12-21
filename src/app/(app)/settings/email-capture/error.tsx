"use client";

// The settings cannot load: one message and Try again. Nothing stale or partial
// is drawn, so an Admin never copies an address that is out of date (E10 S80
// mockup, load error).
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { Head, Ico } from "./parts";

export default function CaptureError() {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <div className="ec">
      <Head />
      <div className="alert alert-danger ec-alert" role="alert">
        <Ico name="warn" />
        <div>
          <p>
            <strong>Email capture settings did not load.</strong>
          </p>
          <p>Nothing was changed. Check your connection and try again.</p>
          <div className="ec-acts">
            <button
              className="btn btn-primary btn-small"
              type="button"
              aria-busy={pending || undefined}
              onClick={() => start(() => router.refresh())}
            >
              Try again
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
